import { spawn } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  BaseWindow,
  BrowserWindow,
  Menu,
  Notification,
  WebContentsView,
  app,
  dialog,
  ipcMain,
  session,
  shell,
  type MenuItemConstructorOptions,
  type WebContents,
  type WebFrameMain,
} from 'electron';
import {
  APP_NAME,
  CHANNELS,
  isNavAction,
  shortcutDigit,
  type HubState,
  type MailcraftStatus,
  type NavAction,
  type OpenItemResult,
  type TestNotificationResult,
  type TestOrderResult,
} from '../shared';
import { backFrom, callsForErrorPage, callsForStoppedPage, errorPageUrl, isErrorPage, retryPlace, stalePages } from './error-page';
import {
  DEFAULT_CONTROL_PORT,
  NotRunningError,
  callControl,
  controlKeyPath,
  executableCandidates,
  openMailcraft,
  settingsDir,
  startOnce,
} from './mailcraft';
import { decideNavigation, decidePopup, originBelongsTo, signInInstead, type ServiceHosts } from './navigation';
import { AlertCentre } from './notify/alert-centre';
import { sendersFrom } from './notify/classify';
import { openMessage, readMailbox, type Ask } from './notify/mail-watch';
import { badgesFor, noticesFor } from './notify/present';
import { practiceItems } from './notify/practice';
import { MailWatcher, needsMailcraftStarted, type WatchSnapshot } from './notify/watcher';
import { runTestOrder } from '../engine/test-order';
import {
  LEAVE,
  QuitIntent,
  PageBallot,
  TouchedPages,
  EMPTY_PAGE_PROBE,
  UNSAVED_CHANGES_PROBE,
  USED_FRAME_PROBE,
  agreeToClose,
  closeAction,
  closingOrder,
  closingStep,
  leaveQuestion,
  mayOpenPopup,
  openGate,
  pageAnswer,
  popupWindowOptions,
  shortcutsReachHub,
  siteMayUse,
  stuckQuestion,
  type PageAnswer,
  type PageInput,
} from './shell-rules';
import { singleFlight } from './single-flight';
import { TABS, layout, signInStores, tabById, type SiteTab, type Tab } from './tabs';
import { agentFor } from './user-agent';

const CHROME_HEIGHT = 48;
const PRELOAD = path.join(__dirname, 'preload.js');
/** The addresses the hub watches for: the website's order emails, Stripe's payment notices, Xero's alerts. */
const website = tabById('website');
const SENDERS = sendersFrom(process.env, website?.kind === 'site' ? website.hosts[0] : undefined);
/** Whether each waiting item's sender failed the mail server's checks, kept once the server's word on it is in. */
const senderChecks = new Map<string, boolean>();
/** How often the hub looks for new mail. */
const WATCH_EVERY_MS = 20_000;

let window: BaseWindow | undefined;
let chrome: WebContentsView | undefined;
const pages = new Map<string, WebContentsView>();
/** The program's own pages; only these may send it commands. */
const trusted = new Set<WebContents>();
let activeId = TABS[0]!.id;
/** Whether the app has been asked to quit, so the window really closes then. */
const quit = new QuitIntent();
/** How many pop-up windows the tabs have open between them. */
let openPopups = 0;
/**
 * A close or quit that is under way, and what happens once every page has gone. Until every page
 * has agreed nothing is closed and there is no ballot; the ballot is the closing itself.
 */
interface Closing {
  ballot?: PageBallot<WebContents>;
  then: () => void;
  /** Carries the close or quit through without the pages that never went, once every page has agreed. */
  force: () => void;
}
let closing: Closing | undefined;
/** Pages the owner has agreed to lose in the close under way; they are closed without being asked again. */
const answeredFor = new Set<WebContents>();
/** Pages that have been told to close and have not gone yet, with the timer that closes them anyway. */
const unanswered = new Map<WebContents, NodeJS.Timeout>();
/** How long a page has to say whether it may be closed. After that the owner is asked instead, so a stuck page cannot keep the hub open. */
const PAGE_ANSWER_MS = 5000;
/**
 * How long the pages have to go once every one of them has agreed to close. A page whose program is
 * stuck, or a slow Mac still starting it, would otherwise keep the hub open for ever.
 */
const CLOSE_DEADLINE_MS = 10_000;
/** With SLINGIN_HUB_TRACE=1 the hub notes each step of closing on its error output, so a close that goes wrong can be read afterwards. */
const TRACE = process.env.SLINGIN_HUB_TRACE === '1';
function trace(message: string): void {
  if (TRACE) console.error(`[hub] ${message}`);
}
/** How much longer a frame inside a page has, once the page itself has answered. One that can answer does so at once. */
const FRAME_ANSWER_MS = 1000;
/** The address a tab was trying to reach when it last failed to load, by tab id. */
const failedAddress = new Map<string, string>();
/** The pages the owner has typed or clicked in since they loaded; only these are asked before they are closed. */
const touched = new TouchedPages<WebContents>();
/** What Electron itself says the hub is, kept from before it is tidied for the tabs that must look like an ordinary browser. */
const ELECTRONS_OWN_AGENT = app.userAgentFallback;
/** How many times in ten seconds a tab is shown its site's sign-in page in place of somewhere the site sent it. */
const SIGN_IN_TRIES = 3;
/** A page may hand at most this many addresses to the normal browser in ten seconds. */
const mayOpenOutside = openGate(5, 10_000);
/** A page that closes itself has its tab opened again, but not for ever: a page that closes as soon as it loads would go round and round. */
const mayOpenAgain = openGate(3, 10_000);

/**
 * Opens an address in the owner's normal browser or mail program. What a page
 * asks for is rate limited; the owner's own "open in browser" button is not,
 * so a page can never use up the owner's allowance.
 */
function openOutside(url: string, askedBy: 'page' | 'owner' = 'page'): void {
  try {
    const { protocol } = new URL(url);
    if (protocol !== 'https:' && protocol !== 'http:' && protocol !== 'mailto:') return;
    if (askedBy === 'owner' || mayOpenOutside(Date.now())) void shell.openExternal(url);
  } catch {
    // Not an address: nothing to open.
  }
}

/** The tab a page belongs to, if it is one of the hub's tabs. */
function tabOf(contents: WebContents): Tab | undefined {
  for (const [id, view] of pages) if (view.webContents === contents) return tabById(id);
  return undefined;
}

/**
 * The pop-up window a page fills, if it is one. `BrowserWindow.fromWebContents` cannot be used for this:
 * for a tab it answers with the hub's own window, which is not the tab's to close.
 */
function popupOf(contents: WebContents): BrowserWindow | undefined {
  return BrowserWindow.getAllWindows().find((popup) => !popup.isDestroyed() && popup.webContents === contents);
}

/** Asks the owner whether a page may be left: one that says it has unsaved changes, or one that is not answering. */
function mayLeave(contents: WebContents, answer: 'objects' | 'silent' = 'objects'): boolean {
  const label = tabOf(contents)?.label;
  const question = answer === 'silent' ? stuckQuestion(label) : leaveQuestion(label);
  // Noted on the error output too: a hub that will not quit because it is waiting for an answer
  // nobody can see (a window on another screen, a build machine) can then be understood afterwards.
  console.error(`${APP_NAME} asked: ${question.message}`);
  // A question attached to a window that is out of sight would never be seen, so it then stands on its own.
  const parent = popupOf(contents) ?? (window?.isVisible() ? window : undefined);
  const choice = parent ? dialog.showMessageBoxSync(parent, question) : dialog.showMessageBoxSync(question);
  return choice === LEAVE;
}

/**
 * Every page that a close would take with it, in the order they are asked: for a quit the pop-up
 * windows first, then the tab on show, then the other tabs.
 */
function openPages(withPopups: boolean): WebContents[] {
  const popups = withPopups ? BrowserWindow.getAllWindows().map((popup) => popup.webContents) : [];
  const tabs = closingOrder([...pages.keys()], activeId).flatMap((id) => pages.get(id)?.webContents ?? []);
  return [...popups, ...tabs].filter((contents) => !contents.isDestroyed());
}

/** The page has answered (or gone), so it is no longer closed on a timer. */
function heardFrom(contents: WebContents): void {
  clearTimeout(unanswered.get(contents));
  unanswered.delete(contents);
}

/**
 * Asks a page, without closing it, whether it would object to being closed. Every frame in the page
 * is asked, since a form inside a frame can hold the unsaved changes; but a frame that says nothing
 * does not make the page one that "is not answering".
 */
function wouldObject(contents: WebContents): Promise<PageAnswer> {
  // A page that has stopped working has nothing left to lose, and would never answer.
  if (contents.isDestroyed() || contents.isCrashed()) return Promise.resolve('agrees');
  const page = contents.mainFrame;
  const asking =
    (probe: string) =>
    async (frame: WebFrameMain): Promise<boolean> =>
      (await frame.executeJavaScript(probe)) === true;
  const limits = { withinMs: PAGE_ANSWER_MS, innerGraceMs: FRAME_ANSWER_MS };
  if (touched.has(contents)) {
    const inner = page.framesInSubtree.filter((frame) => frame !== page);
    return pageAnswer(asking(UNSAVED_CHANGES_PROBE)(page), inner.map(asking(UNSAVED_CHANGES_PROBE)), limits);
  }
  // Nor has a page nobody has typed or clicked in. The page itself is not asked at all, so one that
  // is slow to answer (a sign-in page busy checking for robots) cannot hold up the close, as it could
  // not in a browser. But what goes into a frame from another site is not reported as the page's,
  // so each such frame is asked whether it was used and has unsaved changes. Being only frames,
  // they cannot make the page one that "is not answering".
  const elsewhere = framesElsewhere(contents);
  if (elsewhere.length === 0) return Promise.resolve('agrees');
  return pageAnswer(Promise.resolve(false), elsewhere.map(asking(USED_FRAME_PROBE)), limits).then((answer) => {
    if (answer === 'objects') touched.touch(contents);
    return answer;
  });
}

/** The frames inside a page that belong to another site, and so run apart from it: the hub does not see what is typed into them. */
function framesElsewhere(contents: WebContents): WebFrameMain[] {
  const page = contents.mainFrame;
  return page.framesInSubtree.filter((frame) => frame !== page && frame.processId !== page.processId);
}

/** What the browser reports was done to a page, in the shape the hub's rules read. */
function pageInput(input: { type: string; modifiers?: string[] }): PageInput {
  const key = (input as { key?: unknown }).key;
  const held = new Set(input.modifiers ?? []);
  return {
    type: input.type,
    key: typeof key === 'string' ? key : undefined,
    meta: held.has('meta') || held.has('command') || held.has('cmd'),
    control: held.has('control') || held.has('ctrl'),
  };
}

/**
 * Closes one page, now that every page has agreed. A page the owner has answered for is closed outright.
 * Any other page is still given its say, in case it only objects now: it then answers through
 * 'will-prevent-unload', where the owner decides.
 */
function askToClose(contents: WebContents): void {
  if (contents.isDestroyed()) {
    closing?.ballot?.gone(contents);
    return;
  }
  const popup = popupOf(contents);
  const label = `${popup ? 'window' : (tabOf(contents)?.label ?? 'page')} ${contents.getURL().slice(0, 60)}`;
  trace(`closing: ${label} (${answeredFor.has(contents) || !touched.has(contents) ? 'outright' : 'asking it first'})`);
  unanswered.set(
    contents,
    setTimeout(() => {
      trace(`closing: ${label} did not go in time`);
      unanswered.delete(contents);
      if (popup && !popup.isDestroyed()) popup.destroy();
      else if (!contents.isDestroyed()) contents.close();
    }, PAGE_ANSWER_MS),
  );
  contents.once('destroyed', () => {
    trace(`closing: gone ${label}`);
    heardFrom(contents);
    closing?.ballot?.gone(contents);
  });
  // A page the owner has answered for is closed outright. So is one nobody has used: while the hub is
  // closing, such a page's objection is not listened to anyway, and waiting for it to object (a page
  // still busy loading, on a slow Mac) would only hold up the quit.
  if (answeredFor.has(contents) || !touched.has(contents)) {
    if (popup) popup.destroy();
    else contents.close();
  } else if (popup) popup.close();
  else contents.close({ waitForBeforeUnload: true });
}

/**
 * Closes the open pages and then carries on with the close or quit. Nothing is closed until every
 * page has been asked: the owner is asked about each page that has unsaved changes or does not
 * answer, and one "Stay" leaves every tab and pop-up exactly as it was. Asked for again while it is
 * under way, only what happens at the end changes.
 */
function closePagesThen(withPopups: boolean, then: () => void, force: () => void): void {
  if (closing) {
    closing.then = then;
    closing.force = force;
    return;
  }
  const mine: Closing = { then, force };
  closing = mine;
  trace(`closing: asking ${openPages(withPopups).length} pages`);
  void agreeToClose(openPages(withPopups), wouldObject, mayLeave).then((outcome) => {
    // Called off in the meantime (the owner chose to stay on a page that was reloading, say).
    if (closing !== mine) return;
    if (!outcome.agreed) {
      trace('closing: called off');
      callOffClosing();
      return;
    }
    for (const contents of outcome.answeredFor) answeredFor.add(contents);
    // Every page has agreed, so nothing of the owner's is left in any of them. Should one still not
    // have gone by the deadline, the close goes through without it.
    const deadline = setTimeout(() => {
      if (closing !== mine) return;
      console.error(`${APP_NAME}: a page did not close in time; closing without it`);
      closing = undefined;
      answeredFor.clear();
      for (const contents of [...unanswered.keys()]) heardFrom(contents);
      mine.force();
    }, CLOSE_DEADLINE_MS);
    // A page opened while the others were being asked goes too; it has its say as it closes.
    const pagesToClose = openPages(withPopups);
    trace(`closing: all agreed; closing ${pagesToClose.length} pages`);
    mine.ballot = new PageBallot<WebContents>(pagesToClose, askToClose, () => {
      clearTimeout(deadline);
      trace('closing: every page has gone');
      const finish = closing?.then ?? then;
      closing = undefined;
      answeredFor.clear();
      finish();
    });
    mine.ballot.start();
  });
}

/** Saves what the sites have stored (their sign-ins above all), then ends the hub at once. */
async function exitNow(): Promise<void> {
  const stores = [session.defaultSession, ...signInStores().map((store) => session.fromPartition(store.partition))];
  await Promise.all(
    stores.map(async (ses) => {
      ses.flushStorageData();
      await ses.cookies.flushStore().catch(() => undefined);
    }),
  );
  trace('exiting without waiting for the pages that did not close');
  app.exit(0);
}

/** The owner chose to stay on a page: a close or quit that was waiting on it is called off. */
function callOffClosing(): void {
  if (!closing) return;
  closing.ballot?.callOff();
  closing = undefined;
  answeredFor.clear();
  for (const contents of [...unanswered.keys()]) heardFrom(contents);
  quit.resumed();
  // Should a page have objected only once the closing had begun, tabs closed before it open again:
  // the one on show at once, and the sites out of sight, which are kept live.
  if (window && !pages.has(activeId)) selectTab(activeId);
  openSiteTabs();
}

/** Closes a window a page opened if nothing was ever shown in it: it only started a download, or only led to another site. */
function closeIfEmpty(contents: WebContents): void {
  if (contents.isDestroyed()) return;
  const popup = popupOf(contents);
  if (!popup) return;
  const url = contents.getURL();
  if (url === '') {
    popup.close();
    return;
  }
  // A window opened empty has an address, of a sort. It may hold a preview its opener wrote into it,
  // so it is only closed when there is nothing in it.
  if (url !== 'about:blank') return;
  void contents.executeJavaScript(EMPTY_PAGE_PROBE).then(
    (empty) => {
      if (empty === true && !popup.isDestroyed() && contents.getURL() === 'about:blank') popup.close();
    },
    () => undefined,
  );
}

/**
 * Whether the owner can see a page: a pop-up window on the screen, or the tab on show in the hub's
 * window while that window is on the screen. Site tabs are kept open out of sight too.
 */
function onShow(contents: WebContents): boolean {
  const popup = popupOf(contents);
  if (popup) return popup.isVisible();
  return Boolean(window?.isVisible()) && pages.get(activeId)?.webContents === contents;
}

/**
 * Keeps a signed-in tab, and any window it opens, on its own service. `signInFor`, given for a tab
 * whose site turns signed-out visitors away, names the sign-in page to show in place of an address.
 */
function guard(contents: WebContents, service: ServiceHosts, signInFor?: (url: string) => string | undefined): void {
  const check = (event: { preventDefault(): void }, url: string): void => {
    const decision = decideNavigation(service, url);
    if (decision === 'stay') return;
    event.preventDefault();
    const signIn = decision === 'external' ? signInFor?.(url) : undefined;
    if (signIn !== undefined) {
      // Not from inside the event that has just been called off: a moment later.
      setImmediate(() => {
        if (!contents.isDestroyed()) void contents.loadURL(signIn);
      });
      return;
    }
    if (onShow(contents)) {
      if (decision === 'external') openOutside(url);
      closeIfEmpty(contents);
      return;
    }
    // A page out of sight has nobody looking at it, so nobody asked for anything to open in the normal
    // browser: it stays where it was. One that has never shown anything waits on an empty page; its
    // site is tried again, on show, when its tab is chosen.
    if (contents.getURL() === '') {
      setImmediate(() => {
        if (!contents.isDestroyed() && contents.getURL() === '') void contents.loadURL('about:blank');
      });
    }
  };
  contents.on('will-navigate', (event, url) => check(event, url));
  contents.on('input-event', (_event, input) => touched.input(contents, pageInput(input)));
  contents.on('did-navigate', () => touched.loaded(contents));
  // Redirects are reported for frames inside the page too (a payment or map frame); those are the page's own business.
  contents.on('will-redirect', (event, url) => {
    if (event.isMainFrame) check(event, url);
  });
  // A page with unsaved changes may refuse to be closed, reloaded or left. Electron would then
  // block the close without a word; ask instead, as a browser does. And as in a browser, a page
  // nobody has typed or clicked in is not listened to: it has nothing of the owner's to lose. The
  // hub cannot see what goes into a frame from another site, though, so a page holding one is
  // listened to, except during a close: that has asked such frames already.
  contents.on('will-prevent-unload', (event) => {
    heardFrom(contents); // it has answered; from here the owner decides, however long that takes
    const listen = touched.has(contents) || (!closing && framesElsewhere(contents).length > 0);
    if (!listen || answeredFor.has(contents) || mayLeave(contents)) event.preventDefault();
    else callOffClosing();
  });
  contents.setWindowOpenHandler(({ url }) => {
    // Nor can a page out of sight open a window, or anything in the normal browser.
    if (!onShow(contents)) return { action: 'deny' };
    const decision = decidePopup(service, url);
    if (decision === 'window') {
      if (mayOpenPopup(openPopups)) return { action: 'allow', overrideBrowserWindowOptions: popupWindowOptions() };
      // The hub has as many windows open as it allows. Rather than nothing happening, which would look
      // like the site had broken, the page goes to the normal browser (as often as any page may send one there).
      openOutside(url);
      return { action: 'deny' };
    }
    if (decision === 'external') openOutside(url);
    return { action: 'deny' };
  });
  contents.on('did-create-window', (child) => {
    // Only the service's own pages may open hub windows. A frame from another site inside the page
    // (an advert, a chat widget) could otherwise open one and write a page of its own into it,
    // and a hub window has no address bar to show whose page it is.
    const opener = child.webContents.opener;
    if (opener && !originBelongsTo(service, opener.origin)) {
      child.destroy();
      return;
    }
    // The same goes for a window that is already open: an empty page belongs to whoever put it there.
    child.webContents.on('did-navigate', (_event, url) => {
      if (url === 'about:blank' && !originBelongsTo(service, child.webContents.mainFrame.origin)) child.destroy();
    });
    openPopups += 1;
    child.once('closed', () => {
      openPopups = Math.max(0, openPopups - 1);
    });
    guard(child.webContents, service);
  });
}

function prepareSession(partition: string, identity: 'plain' | 'own'): void {
  const ses = session.fromPartition(partition);
  const agent = agentFor(identity, ELECTRONS_OWN_AGENT);
  ses.setUserAgent(agent);
  // A window a page opens does not take its session's words but the hub-wide ones, which are the plain
  // ones. Where the tabs say what the hub really is, every request is therefore made to say so as it leaves.
  if (identity === 'own') {
    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      callback({ requestHeaders: { ...details.requestHeaders, 'User-Agent': agent } });
    });
  }
  ses.setPermissionRequestHandler((_contents, permission, callback) => callback(siteMayUse(permission)));
  // Without this, Electron answers "yes" whenever a page only looks to see what it may use,
  // and a site could then show notifications in the hub's name without ever asking.
  ses.setPermissionCheckHandler((_contents, permission) => siteMayUse(permission));
  // A window opened only to fetch a file has nothing to show; it is closed once the file is dealt with.
  ses.on('will-download', (_event, item, contents) => {
    if (contents) item.once('done', () => closeIfEmpty(contents));
  });
}

function createSitePage(tab: SiteTab): WebContentsView {
  const view = new WebContentsView({
    webPreferences: {
      partition: tab.partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Out of sight, a page would otherwise be slowed right down and told it is hidden, and many
      // sites then stop updating themselves. Every site tab stays live, as if it were on show.
      backgroundThrottling: false,
    },
  });
  const contents = view.webContents;
  // A sign-in page that itself led back to where the site sends signed-out visitors would go round for ever.
  const maySignIn = openGate(SIGN_IN_TRIES, 10_000);
  guard(contents, tab, (url) => {
    const signIn = signInInstead(tab, url);
    return signIn !== undefined && maySignIn(Date.now()) ? signIn : undefined;
  });
  contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (!callsForErrorPage(code, isMainFrame, url)) return;
    failedAddress.set(tab.id, url || tab.url);
    void contents.loadURL(errorPageUrl(tab.label, url || tab.url, description, tab.url));
  });
  // A page whose own program has ended (it ran out of memory, say) would otherwise leave the tab blank.
  contents.on('render-process-gone', (_event, details) => {
    if (contents.isDestroyed()) return;
    const url = contents.getURL();
    if (!callsForStoppedPage(details.reason, url)) return;
    failedAddress.set(tab.id, url);
    void contents.loadURL(errorPageUrl(tab.label, url, details.reason, tab.url, 'stopped'));
  });
  // Once a page has loaded, "could not be loaded" pages left behind in the history are only in the way of Back and Forward.
  contents.on('did-navigate', (_event, url) => {
    if (isErrorPage(url)) return;
    const history = contents.navigationHistory;
    const entries = history.getAllEntries().map((entry) => entry.url);
    for (const place of stalePages(entries, history.getActiveIndex())) history.removeEntryAtIndex(place);
  });
  void contents.loadURL(tab.url);
  return view;
}

/** Where Back would take a tab, as a place in its history, or -1 when there is nowhere to go. */
function backPlace(contents: WebContents): number {
  const history = contents.navigationHistory;
  return backFrom(history.getAllEntries().map((entry) => entry.url), history.getActiveIndex());
}

function createLocalPage(page: string): WebContentsView {
  const view = new WebContentsView({
    webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const contents = view.webContents;
  trusted.add(contents);
  contents.once('destroyed', () => trusted.delete(contents));
  contents.on('will-navigate', (event, url) => {
    event.preventDefault();
    openOutside(url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  void contents.loadFile(path.join(__dirname, page));
  return view;
}

function pageFor(tab: Tab): WebContentsView {
  let view = pages.get(tab.id);
  if (!view) {
    view = tab.kind === 'site' ? createSitePage(tab) : createLocalPage(tab.page);
    pages.set(tab.id, view);
    window?.contentView.addChildView(view);
    const made = view;
    // A page that has closed is forgotten, so selecting its tab again makes a fresh one.
    made.webContents.once('destroyed', () => {
      if (pages.get(tab.id) !== made) return;
      pages.delete(tab.id);
      if (!window || window.isDestroyed()) return;
      window.contentView.removeChildView(made);
      // A page can close itself ("you can close this window now"). Unless the hub is closing its pages
      // itself, the tab gets its site again rather than a blank: on show if it was, and otherwise out
      // of sight, so that it stays live.
      if (closing || !mayOpenAgain(Date.now())) return;
      if (tab.id === activeId) selectTab(tab.id);
      else if (tab.kind === 'site') openSiteTabs();
    });
    for (const event of ['did-navigate', 'did-navigate-in-page', 'did-start-loading', 'did-stop-loading'] as const) {
      view.webContents.on(event as 'did-stop-loading', () => {
        if (tab.id === activeId) sendState();
      });
    }
  }
  return view;
}

/**
 * Opens a page for every site tab that has none, out of sight. Site tabs are kept live, so what a site
 * shows (a new email, a payment) is up to date before its tab is chosen. The Mail tab is left until it
 * is chosen: its page starts MailCraft.
 */
function openSiteTabs(): void {
  if (!window) return;
  for (const tab of TABS) if (tab.kind === 'site') pageFor(tab);
  arrange();
}

function currentState(): HubState {
  const tab = tabById(activeId);
  const contents = pages.get(activeId)?.webContents;
  const browsable = tab?.kind === 'site';
  return {
    tabs: TABS.map(({ id, label, kind }) => ({ id, label, kind })),
    activeId,
    browsable,
    address: browsable && contents && !contents.isDestroyed() ? contents.getURL() : '',
    canGoBack: browsable && contents !== undefined && backPlace(contents) >= 0,
    canGoForward: browsable && (contents?.navigationHistory.canGoForward() ?? false),
    loading: browsable && (contents?.isLoading() ?? false),
    badges: badgesFor(watcher.snapshot),
  };
}

function sendState(): void {
  const state = currentState();
  for (const contents of trusted) {
    if (!contents.isDestroyed()) contents.send(CHANNELS.state, state);
  }
}

function arrange(): void {
  if (!window || !chrome) return;
  const [width = 0, height = 0] = window.getContentSize();
  const boxes = layout({ width, height }, CHROME_HEIGHT);
  chrome.setBounds(boxes.chrome);
  for (const [id, view] of pages) {
    view.setBounds(boxes.page);
    view.setVisible(id === activeId);
  }
}

function selectTab(id: string): void {
  const tab = tabById(id);
  if (!tab) return;
  activeId = id;
  if (!window) {
    // No window to show it in (it was closed): make one, which opens on this tab.
    createWindow();
    return;
  }
  // A Mail page that is only now being created asks for MailCraft itself once it has loaded.
  const mailPageWasOpen = pages.has('mail');
  const pageWasOpen = pages.has(id);
  const view = pageFor(tab);
  arrange();
  // A site tab left blank out of sight (its site sent it elsewhere) tries its site again, now on show.
  const shown = view.webContents;
  if (tab.kind === 'site' && pageWasOpen && !shown.isLoading() && (shown.getURL() === '' || shown.getURL() === 'about:blank')) {
    void shown.loadURL(tab.url);
  }
  view.webContents.focus();
  sendState();
  if (id === 'mail' && mailPageWasOpen) void showMailcraft();
}

function navigate(action: NavAction): void {
  const tab = tabById(activeId);
  const contents = pages.get(activeId)?.webContents;
  if (!tab || tab.kind !== 'site' || !contents) return;
  // While the "could not be loaded" page is showing, Reload and Open in browser mean the address that failed.
  const showing = contents.getURL();
  const address = isErrorPage(showing) ? (failedAddress.get(tab.id) ?? tab.url) : showing;
  const history = contents.navigationHistory;
  if (action === 'back') {
    const place = backPlace(contents);
    if (place >= 0) history.goToIndex(place);
  } else if (action === 'forward') history.goForward();
  else if (action === 'reload') {
    // The failed address sits just beneath its error page: trying it again there adds nothing to the history.
    const place = retryPlace(history.getAllEntries().map((entry) => entry.url), history.getActiveIndex(), address);
    if (address === showing) contents.reload();
    else if (place >= 0) history.goToIndex(place);
    else void contents.loadURL(address);
  } else if (action === 'home') void contents.loadURL(tab.url);
  else if (decideNavigation(tab, address) === 'stay') openOutside(address, 'owner');
  // Give the keyboard back to the page, so a second press of Space or Enter does not press the button again.
  contents.focus();
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

const CONTROL_PORT = Number(process.env.SLINGIN_HUB_MAILCRAFT_PORT) || DEFAULT_CONTROL_PORT;

/** The key MailCraft wrote for its control port, or null when it is not running with one. */
async function readControlKey(): Promise<string | null> {
  const keyFile = controlKeyPath(settingsDir(process.platform, process.env, homedir()), CONTROL_PORT, process.platform);
  try {
    return (await readFile(keyFile, 'utf8')).trim() || null;
  } catch {
    return null;
  }
}

/** Starts MailCraft's program, unless one this hub started a moment ago is still coming up. */
const startMailcraft = startOnce((executable, args, env) => {
  const child = spawn(executable, args, { detached: true, stdio: 'ignore', env: { ...process.env, ...env } });
  child.unref();
  return {
    ended: (then) => {
      child.once('error', then);
      child.once('exit', then);
    },
  };
}, Date.now);

async function runMailcraft(): Promise<MailcraftStatus> {
  try {
    return await openMailcraft({
      port: CONTROL_PORT,
      readKey: readControlKey,
      candidates: executableCandidates(process.platform, process.env),
      exists,
      launch: startMailcraft,
    });
  } catch (error) {
    return { state: 'error', message: error instanceof Error ? error.message : String(error) };
  }
}

/** Opens MailCraft and tells the Mail page how it went. Clicks while it is being asked share one attempt. */
const showMailcraft = singleFlight(async (): Promise<MailcraftStatus> => {
  const tell = (status: MailcraftStatus): void => {
    const mailPage = pages.get('mail')?.webContents;
    if (mailPage && !mailPage.isDestroyed()) mailPage.send(CHANNELS.mailcraft, status);
  };
  tell({ state: 'opening' });
  const status = await runMailcraft();
  tell(status);
  // Look for mail as soon as MailCraft has had a moment to come up, rather than at the next round.
  for (const delay of [1500, 5000, 10_000]) setTimeout(() => void watcher.check(), delay).unref();
  return status;
});

/** Asks the running MailCraft one thing over its control port. */
const askMailcraft: Ask = async (method, params) => {
  const key = await readControlKey();
  if (!key) throw new NotRunningError('MailCraft is not running with its control port');
  return callControl({ port: CONTROL_PORT, key, method, params, timeoutMs: 8000 });
};

/** Brings the hub to the front on one of its tabs. */
function revealHub(tabId: string): void {
  if (!window) createWindow();
  if (window?.isMinimized()) window.restore();
  window?.show();
  window?.focus();
  if (process.platform === 'darwin') app.focus({ steal: true });
  selectTab(tabId);
}

const alerts = new AlertCentre({
  post: (alert, handlers) => {
    if (!Notification.isSupported()) return null;
    const notification = new Notification({ title: alert.title, body: alert.body });
    notification.on('click', handlers.clicked);
    notification.on('close', handlers.gone);
    notification.on('failed', handlers.gone);
    notification.show();
    return notification;
  },
  reveal: () => revealHub('dashboard'),
});

function sendNotices(snapshot: WatchSnapshot): void {
  const notices = noticesFor(snapshot);
  for (const contents of trusted) {
    if (!contents.isDestroyed()) contents.send(CHANNELS.notices, notices);
  }
}

/** Puts the new counts everywhere they show: the Dock icon, the tabs and the Dashboard. */
function showCounts(snapshot: WatchSnapshot): void {
  app.setBadgeCount(snapshot.items.length);
  // An item can stop waiting without being opened here (its email read in MailCraft, a practice run replaced).
  alerts.keepOnly(new Set(snapshot.items.map((item) => item.key)));
  if (snapshot.items.length === 0) alerts.dismissAll();
  sendState();
  sendNotices(snapshot);
}

const watcher = new MailWatcher({
  read: () => readMailbox(askMailcraft, SENDERS, senderChecks),
  alert: (alert) => alerts.show(alert),
  changed: showCounts,
});

/** Opens a waiting item's email in MailCraft; once that has worked the item stops counting. */
async function openItem(key: string): Promise<OpenItemResult> {
  const item = watcher.snapshot.items.find((candidate) => candidate.key === key);
  if (!item) return { state: 'gone' };
  if (item.mailId === undefined) {
    // A practice item has no email behind it.
    watcher.open(key);
    alerts.dismiss(key);
    return { state: 'opened' };
  }
  try {
    // The email is shown and marked read by now; if MailCraft's window did not come forward, bring it the other way.
    const { raised } = await openMessage(askMailcraft, item.mailId);
    if (!raised) void showMailcraft();
  } catch (error) {
    if (error instanceof NotRunningError) {
      void showMailcraft();
      return { state: 'mail-closed' };
    }
    return { state: 'failed', message: error instanceof Error ? error.message : String(error) };
  }
  watcher.open(key);
  alerts.dismiss(key);
  void watcher.check();
  return { state: 'opened' };
}

/**
 * Runs the made-up order. When every step passes, three practice items go on
 * the waiting list so the badges and notifications can be seen working.
 */
async function runPractice(): Promise<TestOrderResult> {
  const result = await runTestOrder();
  if (result.ok) watcher.raise(practiceItems(result, new Date().toISOString()));
  return result;
}

/** Shows one notification so the owner can see whether the Mac lets them through. */
function testNotification(): Promise<TestNotificationResult> {
  if (!Notification.isSupported()) return Promise.resolve({ state: 'unsupported' });
  return new Promise((resolve) => {
    const notification = new Notification({ title: APP_NAME, body: 'Notifications are working.' });
    // Held until it is closed, so a click on it still reaches the hub.
    testNotifications.add(notification);
    const finish = (result: TestNotificationResult): void => {
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => finish({ state: 'sent' }), 3000);
    notification.once('show', () => finish({ state: 'shown' }));
    notification.once('failed', (_event, error) => {
      testNotifications.delete(notification);
      finish({ state: 'failed', message: error });
    });
    notification.once('close', () => testNotifications.delete(notification));
    notification.on('click', () => revealHub('dashboard'));
    notification.show();
  });
}
const testNotifications = new Set<Notification>();

function buildMenu(): void {
  const mac = process.platform === 'darwin';
  const tabItems: MenuItemConstructorOptions[] = TABS.map((tab, index) => {
    const digit = shortcutDigit(index);
    return { label: tab.label, ...(digit ? { accelerator: `CmdOrCtrl+${digit}` } : {}), click: () => revealHub(tab.id) };
  });
  // The shortcuts below act on the hub's tabs, so they do nothing while a pop-up window is in front.
  const inHub =
    (action: () => void) =>
    (_item: unknown, focused: BaseWindow | undefined): void => {
      const hub = window && {
        visible: window.isVisible(),
        minimized: window.isMinimized(),
        otherWindowInFront: focused !== undefined && focused !== window,
      };
      if (shortcutsReachHub(hub)) action();
    };
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        ...tabItems,
        { type: 'separator' },
        { label: 'Back', accelerator: mac ? 'Cmd+[' : 'Alt+Left', click: inHub(() => navigate('back')) },
        { label: 'Forward', accelerator: mac ? 'Cmd+]' : 'Alt+Right', click: inHub(() => navigate('forward')) },
        { label: 'Reload This Tab', accelerator: 'CmdOrCtrl+R', click: inHub(() => navigate('reload')) },
        { label: 'Tab Home', accelerator: 'CmdOrCtrl+Shift+H', click: inHub(() => navigate('home')) },
        { type: 'separator' },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: inHub(() => zoom(1)) },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: inHub(() => zoom(-1)) },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: inHub(() => zoom(0)) },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function zoom(step: -1 | 0 | 1): void {
  const contents = pages.get(activeId)?.webContents;
  if (!contents) return;
  contents.setZoomLevel(step === 0 ? 0 : Math.max(-3, Math.min(3, contents.getZoomLevel() + step * 0.5)));
}

/**
 * Starts looking for new mail, and keeps looking while the hub runs (on a Mac
 * that includes while its window is closed). New mail can only be seen through
 * MailCraft, so MailCraft is started alongside the hub when it is not running.
 */
function startWatching(): void {
  void (async () => {
    await watcher.check();
    if (needsMailcraftStarted(watcher.snapshot.status) && process.env.SLINGIN_HUB_START_MAILCRAFT !== '0') {
      await showMailcraft();
    }
  })();
  setInterval(() => void watcher.check(), WATCH_EVERY_MS);
}

function fromOwnPage(sender: WebContents): boolean {
  return trusted.has(sender);
}

function createWindow(): void {
  // A window being opened means any earlier quit did not go through.
  quit.resumed();
  window = new BaseWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 600,
    title: APP_NAME,
    backgroundColor: '#14161a',
  });
  chrome = new WebContentsView({
    webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  trusted.add(chrome.webContents);
  chrome.webContents.on('will-navigate', (event) => event.preventDefault());
  chrome.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.contentView.addChildView(chrome);
  void chrome.webContents.loadFile(path.join(__dirname, 'chrome.html'));

  window.on('resize', arrange);
  window.on('close', (event) => {
    if (!window) return;
    const step = closingStep({ action: closeAction(process.platform, quit.active), open: openPages(true).length });
    if (step === 'close') return;
    event.preventDefault();
    if (step === 'ask') {
      // A real close takes the tabs with it, and with them the pop-up windows they opened.
      // Each is asked first, so one with unsaved changes can keep the hub open.
      closePagesThen(
        true,
        () => window?.close(),
        () => window?.destroy(),
      );
      return;
    }
    // On a Mac the hub keeps running with its window out of sight; hiding it keeps every tab as it was.
    const hiding = window;
    if (hiding.isFullScreen()) {
      hiding.once('leave-full-screen', () => hiding.hide());
      hiding.setFullScreen(false);
    } else {
      hiding.hide();
    }
  });
  window.on('closed', () => {
    trace('window closed');
    // The pages do not go away with the window by themselves; without this they would run on unseen.
    for (const view of [chrome, ...pages.values()]) {
      if (view && !view.webContents.isDestroyed()) view.webContents.close();
    }
    window = undefined;
    chrome = undefined;
    pages.clear();
    trusted.clear();
    failedAddress.clear();
  });
  selectTab(activeId);
  openSiteTabs();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setName(APP_NAME);
  // The default for every window, including the ones pages open, which a session's own setting does not reach.
  app.userAgentFallback = agentFor('plain', ELECTRONS_OWN_AGENT);
  app.on('second-instance', () => revealHub(activeId));
  app.on('before-quit', (event) => {
    trace(`asked to quit; ${openPages(true).length} pages open`);
    // Quitting closes every tab and pop-up. They are all asked first, before any page or window is
    // touched, so that choosing to stay on a page with unsaved changes leaves the hub exactly as it was.
    if (closingStep({ action: 'close', open: openPages(true).length }) === 'ask') {
      event.preventDefault();
      closePagesThen(
        true,
        () => app.quit(),
        () => void exitNow(),
      );
      return;
    }
    quit.begin();
  });

  ipcMain.handle(CHANNELS.getState, (event) => (fromOwnPage(event.sender) ? currentState() : undefined));
  ipcMain.on(CHANNELS.select, (event, id: unknown) => {
    if (fromOwnPage(event.sender) && typeof id === 'string') selectTab(id);
  });
  ipcMain.on(CHANNELS.nav, (event, action: unknown) => {
    if (fromOwnPage(event.sender) && isNavAction(action)) navigate(action);
  });
  ipcMain.handle(CHANNELS.openMailcraft, (event) => (fromOwnPage(event.sender) ? showMailcraft() : undefined));
  ipcMain.handle(CHANNELS.getNotices, (event) => (fromOwnPage(event.sender) ? noticesFor(watcher.snapshot) : undefined));
  ipcMain.handle(CHANNELS.openItem, (event, key: unknown) =>
    fromOwnPage(event.sender) && typeof key === 'string' ? openItem(key) : undefined,
  );
  ipcMain.handle(CHANNELS.testNotification, (event) => (fromOwnPage(event.sender) ? testNotification() : undefined));
  ipcMain.handle(CHANNELS.runTestOrder, (event) => (fromOwnPage(event.sender) ? runPractice() : undefined));

  void app.whenReady().then(() => {
    for (const store of signInStores()) prepareSession(store.partition, store.identity);
    // An installed app carries its own icon; run from source, the Dock would show Electron's.
    if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(path.join(__dirname, 'icon.png'));
    buildMenu();
    createWindow();
    app.on('activate', () => {
      quit.resumed();
      if (!window) createWindow();
      else window.show();
    });
    startWatching();
  });

  app.on('will-quit', () => trace('quitting'));
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
