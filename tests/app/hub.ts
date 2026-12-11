/**
 * Starts the real, built hub for a test and gives the test hands to drive it with.
 *
 * Each hub gets a throw-away profile folder and a stand-in mail program, and
 * the test replaces three things inside it: the sites behind the tabs (made-up
 * pages served from memory, so nothing is fetched from the real website, Xero,
 * Stripe or Claude), the "open in the normal browser" call (recorded instead)
 * and the "Leave this page?" question (answered by the test).
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { TABS } from '../../src/main/tabs';
import { FakeMailcraft, type FakeMail } from './fake-mailcraft';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ELECTRON = createRequire(import.meta.url)('electron') as unknown as string;

/** The addresses the test hub watches for, so no real sender is ever involved. */
export const TEST_SENDERS = {
  website: 'orders@shop.example',
  stripe: 'notifications@payments.example',
  xero: 'messaging-service@books.example',
};

export const STAY = 1;
export const LEAVE = 0;

interface TestGlobals {
  __opened: string[];
  __asked: string[];
  __answer: number;
  __requests: string[];
  __agents: string[];
  __unreachable: string[];
  __leadingOff: string[];
  __slowToAnswer: string[];
  __redirects: Record<string, string>;
  __objecting: string[];
}

export interface HubOptions {
  mails?: FakeMail[];
  /** 'running' (the default), 'closed' (nothing on the port, no key file) or 'impostor' (a program that cannot prove it is MailCraft). */
  mailcraft?: 'running' | 'closed' | 'impostor';
  /** The most memory, in megabytes, the hub's own program may use: a hub that runs away then stops at once instead of filling the machine. */
  memoryLimitMb?: number;
  /** Settings for the hub's own environment, over the ones every test hub is given. */
  env?: Record<string, string>;
}

export interface WaitingRow {
  kind: string;
  title: string;
  detail: string;
  caution: string | null;
  practice: boolean;
  button: string;
}

/** Tries something until it stops throwing, for things the hub does a moment later. */
export async function eventually<T>(attempt: () => T | Promise<T>, timeoutMs = 10_000, everyMs = 100): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, everyMs));
    }
  }
}

export class Hub {
  private readonly tabPages = new Map<string, Page>();
  private exited = false;
  private errorOutput = '';

  constructor(
    readonly app: ElectronApplication,
    readonly fake: FakeMailcraft,
    readonly folder: string,
    private readonly launchArgs: string[],
    private readonly launchEnv: Record<string, string>,
  ) {
    app.on('close', () => {
      this.exited = true;
    });
    app.process().stderr?.on('data', (chunk: Buffer) => {
      this.errorOutput += chunk.toString();
    });
  }

  /** Everything the hub has written to its error output, which is where it notes what it asked the owner. */
  said(): string {
    return this.errorOutput;
  }

  get settingsDir(): string {
    return path.join(this.folder, 'mailcraft-settings');
  }

  /** Whether the hub's process has ended. */
  get hasQuit(): boolean {
    return this.exited;
  }

  private urls(): string[] {
    return this.app.windows().map((page) => page.url());
  }

  /** One of the hub's pages, by what its address looks like. */
  async page(matches: (url: string) => boolean): Promise<Page> {
    return eventually(() => {
      const found = this.app.windows().find((page) => !page.isClosed() && matches(page.url()));
      if (!found) throw new Error(`no such page among: ${this.urls().join(' | ')}`);
      return found;
    });
  }

  /**
   * The strip of tabs along the top, once it has drawn its tabs. A page can be reached a moment
   * before its script has drawn anything, and a slow machine makes that moment long enough to read
   * an empty strip.
   */
  async chrome(): Promise<Page> {
    const page = await this.page((url) => url.endsWith('/chrome.html'));
    await page.locator('#tabs .tab').first().waitFor({ state: 'attached' });
    return page;
  }

  /** The Dashboard, once it has drawn its list of programs. */
  async dashboard(): Promise<Page> {
    const page = await this.page((url) => url.endsWith('/dashboard.html'));
    await page.locator('#cards .card').first().waitFor({ state: 'attached' });
    return page;
  }

  /** Chooses a tab by clicking it, and gives back the page it shows. */
  async openTab(id: string): Promise<Page> {
    const chrome = await this.chrome();
    const known = this.tabPages.get(id);
    const tab = chrome.locator(`.tab[data-id="${id}"]`);
    if (known && !known.isClosed()) {
      await tab.click();
    } else {
      const before = new Set(this.app.windows());
      await tab.click();
      const made = await eventually(() => {
        const fresh = this.app.windows().filter((page) => !before.has(page) && !page.isClosed());
        if (id === 'dashboard' || fresh.length === 0) {
          const dashboard = this.app.windows().find((page) => page.url().endsWith('/dashboard.html'));
          if (id === 'dashboard' && dashboard) return dashboard;
          throw new Error(`the ${id} tab made no page; open pages: ${this.urls().join(' | ')}`);
        }
        return fresh[0]!;
      });
      // The hub answers a page's "unsaved changes" objection itself; the test driver must keep out of it.
      made.on('dialog', () => undefined);
      this.tabPages.set(id, made);
    }
    await eventually(async () => {
      const selected = await chrome.locator('.tab[aria-selected="true"]').getAttribute('data-id');
      if (selected !== id) throw new Error(`the ${id} tab is not selected (${String(selected)} is)`);
    });
    const page = this.tabPages.get(id)!;
    await page.waitForLoadState('load');
    return page;
  }

  /** The count shown on each tab, by tab id; an empty string where there is none. */
  async badges(): Promise<Record<string, string>> {
    const chrome = await this.chrome();
    return chrome.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll<HTMLElement>('.tab')].map((tab) => {
          const badge = tab.querySelector<HTMLElement>('.badge');
          return [tab.dataset.id ?? '', badge && !badge.hidden ? (badge.textContent ?? '') : ''];
        }),
      ),
    );
  }

  /** The rows under "Waiting for you" on the Dashboard, top to bottom. */
  async waiting(): Promise<WaitingRow[]> {
    const dashboard = await this.dashboard();
    return dashboard.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#items li.item')].map((row) => ({
        kind: row.dataset.kind ?? '',
        title: row.querySelector('strong')?.textContent ?? '',
        detail: row.querySelector('.detail')?.textContent ?? '',
        caution: row.querySelector('.caution')?.textContent ?? null,
        practice: row.dataset.practice === 'true',
        button: row.querySelector('button')?.textContent ?? '',
      })),
    );
  }

  /** What the Dashboard says about whether it can see new mail. */
  async watchLine(): Promise<{ state: string; text: string; openButtonShown: boolean }> {
    const dashboard = await this.dashboard();
    return dashboard.evaluate(() => {
      const watch = document.getElementById('watch');
      const open = document.getElementById('watch-open');
      return { state: watch?.dataset.state ?? '', text: watch?.textContent ?? '', openButtonShown: open ? !open.hidden : false };
    });
  }

  /** Addresses the hub handed to the normal browser since the last time this was asked. */
  opened(): Promise<string[]> {
    return this.app.evaluate(() => (globalThis as unknown as TestGlobals).__opened.splice(0));
  }

  /** The "Leave …?" questions the hub asked since the last time this was asked. */
  asked(): Promise<string[]> {
    return this.app.evaluate(() => (globalThis as unknown as TestGlobals).__asked.splice(0));
  }

  /** Every question the hub has asked since it started, read from a file so it can still be told after the hub has quit. */
  async askedInAll(): Promise<string[]> {
    const text = await readFile(path.join(this.folder, 'asked.log'), 'utf8').catch(() => '');
    return text.split('\n').filter(Boolean);
  }

  /** How the next "Leave …?" questions are answered: STAY or LEAVE. */
  async answer(choice: number): Promise<void> {
    await this.app.evaluate((_electron, value) => {
      (globalThis as unknown as TestGlobals).__answer = value;
    }, choice);
  }

  /** Every address the made-up sites were asked for, oldest first. */
  siteRequests(): Promise<string[]> {
    return this.app.evaluate(() => [...(globalThis as unknown as TestGlobals).__requests]);
  }

  /** What each request said the browser was, as "address browser" in the order the requests arrived. */
  siteAgents(): Promise<string[]> {
    return this.app.evaluate(() => [...(globalThis as unknown as TestGlobals).__agents]);
  }

  /** Makes addresses that start with any of these fail to load, as when the internet is down. */
  async setUnreachable(prefixes: string[]): Promise<void> {
    await this.app.evaluate((_electron, value) => {
      (globalThis as unknown as TestGlobals).__unreachable = value;
    }, prefixes);
  }

  /** Makes addresses that start with any of these send the browser off to another site, as a sign-in page on a domain the tab does not have would. */
  async setLeadingOff(prefixes: string[]): Promise<void> {
    await this.app.evaluate((_electron, value) => {
      (globalThis as unknown as TestGlobals).__leadingOff = value;
    }, prefixes);
  }

  /**
   * Makes each of these addresses, exactly as written, send the browser on to the address beside it:
   * the hops of a sign-in, or a site turning a signed-out visitor away.
   */
  async setRedirects(onward: Record<string, string>): Promise<void> {
    await this.app.evaluate((_electron, value) => {
      (globalThis as unknown as TestGlobals).__redirects = value;
    }, onward);
  }

  /** The narrowest the hub's window lets itself be made. */
  narrowestWidth(): Promise<number> {
    return this.app.evaluate(({ BaseWindow, BrowserWindow }) => {
      const popups = new Set<unknown>(BrowserWindow.getAllWindows());
      const hub = BaseWindow.getAllWindows().find((candidate) => !popups.has(candidate));
      return hub?.getMinimumSize()[0] ?? 0;
    });
  }

  /**
   * Makes pages whose addresses start with any of these take a minute over being told they are about
   * to close, as a page that does a lot of tidying up at that moment would.
   */
  async setSlowToAnswer(prefixes: string[]): Promise<void> {
    await this.app.evaluate((_electron, value) => {
      (globalThis as unknown as TestGlobals).__slowToAnswer = value;
    }, prefixes);
  }

  /**
   * Makes pages whose addresses start with any of these object to being closed or left, whether or
   * not anything was typed in them, as a form that guards its fields does.
   */
  async setObjecting(prefixes: string[]): Promise<void> {
    await this.app.evaluate((_electron, value) => {
      (globalThis as unknown as TestGlobals).__objecting = value;
    }, prefixes);
  }

  /** Makes the page at an address stop working, as a page that has run out of memory does. */
  async crashPage(address: string): Promise<void> {
    await this.app.evaluate(({ webContents }, url) => {
      const page = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
      if (!page) throw new Error('no page at ' + url);
      page.forcefullyCrashRenderer();
    }, address);
  }

  /**
   * The words on the hub's page whose address starts as given, read by the hub itself, or null when
   * there is no such page or it has stopped working. (Unlike a page handle, this still works for a
   * page that had to be started afresh.)
   */
  textOf(addressStart: string): Promise<string | null> {
    return this.app.evaluate(async ({ webContents }, start) => {
      const page = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(start));
      if (!page || page.isCrashed()) return null;
      return (await page.executeJavaScript('document.body.innerText')) as string;
    }, addressStart);
  }

  /**
   * Runs a line of script in the page at an address, the way the page's own code runs. The test
   * driver's own way of running script in a page counts, to the browser, as the owner using the
   * page; this does not.
   */
  async runInPage(address: string, script: string): Promise<void> {
    await this.app.evaluate(
      async ({ webContents }, given) => {
        const page = webContents.getAllWebContents().find((contents) => contents.getURL() === given.address);
        if (!page) throw new Error('no page at ' + given.address);
        await page.executeJavaScript(given.script, false);
      },
      { address, script },
    );
  }

  /** How many windows the hub has open: its own, and the pop-ups its tabs opened. */
  windowCounts(): Promise<{ hub: number; popups: number }> {
    return this.app.evaluate(({ BaseWindow, BrowserWindow }) => {
      const popups = BrowserWindow.getAllWindows().length;
      return { hub: BaseWindow.getAllWindows().length - popups, popups };
    });
  }

  /** How wide the screen lets the hub's window be. */
  screenWidth(): Promise<number> {
    return this.app.evaluate(({ screen }) => screen.getPrimaryDisplay().workAreaSize.width);
  }

  /** Drags the hub's window to a new size. */
  async resize(width: number, height: number): Promise<void> {
    await this.app.evaluate(
      ({ BaseWindow, BrowserWindow }, size) => {
        const popups = new Set<unknown>(BrowserWindow.getAllWindows());
        BaseWindow.getAllWindows()
          .find((candidate) => !popups.has(candidate))
          ?.setContentSize(size.width, size.height);
      },
      { width, height },
    );
    const chrome = await this.chrome();
    await eventually(async () => {
      const now = await chrome.evaluate(() => window.innerWidth);
      if (now !== width) throw new Error(`the window is ${now} wide, not ${width}`);
    });
    // Let the page hear about its new size and draw once more before anything is measured.
    await chrome.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }

  /** Chooses an item from the View menu, as its keyboard shortcut would. */
  async chooseFromViewMenu(label: string): Promise<void> {
    await this.app.evaluate(({ Menu }, wanted) => {
      const view = Menu.getApplicationMenu()?.items.find((item) => item.label === 'View');
      const item = view?.submenu?.items.find((candidate) => candidate.label === wanted);
      if (!item) throw new Error(`the View menu has no "${wanted}"`);
      item.click();
    }, label);
  }

  /** The zoom of the page showing an address that ends this way. */
  zoomOf(urlEnding: string): Promise<number> {
    return this.app.evaluate(({ webContents }, ending) => {
      const found = webContents.getAllWebContents().find((contents) => contents.getURL().endsWith(ending));
      if (!found) throw new Error(`no page ends with ${ending}`);
      return found.getZoomLevel();
    }, urlEnding);
  }

  /** Asks the hub to quit, as ⌘Q does, and says whether it had gone within the time allowed. */
  async quit(waitMs = 6000): Promise<boolean> {
    await this.app
      .evaluate(({ app }) => {
        setTimeout(() => app.quit(), 0);
      })
      .catch(() => undefined);
    return this.waitForExit(waitMs);
  }

  /** Presses the hub window's close button. */
  async pressClose(): Promise<void> {
    await this.app
      .evaluate(({ BaseWindow, BrowserWindow }) => {
        const popups = new Set<unknown>(BrowserWindow.getAllWindows());
        const hub = BaseWindow.getAllWindows().find((candidate) => !popups.has(candidate));
        setTimeout(() => hub?.close(), 0);
      })
      .catch(() => undefined);
  }

  async waitForExit(waitMs: number): Promise<boolean> {
    const deadline = Date.now() + waitMs;
    while (!this.exited && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
    return this.exited;
  }

  /** Starts the hub a second time with the same profile, as a second click on its icon would; resolves when that copy ends. */
  startAgain(): Promise<number | null> {
    return new Promise((resolve, reject) => {
      const second = spawn(ELECTRON, this.launchArgs, { env: this.launchEnv, stdio: 'ignore' });
      const timer = setTimeout(() => {
        second.kill('SIGKILL');
        reject(new Error('the second copy of the hub kept running'));
      }, 15_000);
      second.once('error', reject);
      second.once('exit', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
  }

  /** Ends the test's hub however it was left, and removes its folders. */
  async dispose(): Promise<void> {
    if (!this.exited) {
      await this.answer(LEAVE).catch(() => undefined);
      if (!(await this.quit(4000))) this.app.process().kill('SIGKILL');
      await this.waitForExit(4000);
    }
    await this.fake.stop();
    await rm(this.folder, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function launchHub(options: HubOptions = {}): Promise<Hub> {
  if (process.platform === 'linux' && !process.env.DISPLAY) {
    throw new Error('The app tests need a screen. On Linux without one, run: xvfb-run -a npm run test:app');
  }
  const mode = options.mailcraft ?? 'running';
  const folder = await mkdtemp(path.join(tmpdir(), 'hub-app-test-'));
  const settingsDir = path.join(folder, 'mailcraft-settings');
  const fake = new FakeMailcraft(options.mails ?? []);
  await fake.start();
  if (mode === 'closed') {
    // Remember the port, then leave nothing listening on it.
    await fake.stop();
  } else {
    if (mode === 'impostor') fake.proves = false;
    await fake.writeKeyFile(settingsDir);
  }

  const args = [
    // Chromium's own sandbox cannot start for root, which is what a build machine usually runs as.
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    `--user-data-dir=${path.join(folder, 'profile')}`,
    // A made-up camera and microphone, so a page asking for them gets as far as the hub's answer.
    '--use-fake-device-for-media-stream',
    ...(options.memoryLimitMb ? [`--js-flags=--max-old-space-size=${options.memoryLimitMb}`] : []),
    ROOT,
  ];
  const env: Record<string, string> = {
    ...(Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined)) as Record<string, string>),
    SLINGIN_HUB_MAILCRAFT_PORT: String(fake.port),
    SLINGIN_HUB_MAILCRAFT_SETTINGS: settingsDir,
    // The test hub must never start, or bring forward, a real MailCraft.
    SLINGIN_HUB_START_MAILCRAFT: '0',
    SLINGIN_HUB_WEBSITE_SENDERS: TEST_SENDERS.website,
    SLINGIN_HUB_STRIPE_SENDERS: TEST_SENDERS.stripe,
    SLINGIN_HUB_XERO_SENDERS: TEST_SENDERS.xero,
    ...options.env,
  };

  const app = await _electron.launch({ executablePath: ELECTRON, args, env });
  const hub = new Hub(app, fake, folder, args, env);
  const partitions = [...new Set(TABS.flatMap((tab) => (tab.kind === 'site' ? [tab.partition] : [])))];
  const setup = { sitePartitions: partitions, askedLog: path.join(folder, 'asked.log'), downloads: path.join(folder, 'downloads') };
  await app.evaluate(async ({ app: electronApp, dialog, session, shell }, { sitePartitions, askedLog, downloads }) => {
    await electronApp.whenReady();
    const files = process.getBuiltinModule('node:fs');
    const globals = globalThis as unknown as TestGlobals;
    globals.__opened = [];
    globals.__asked = [];
    globals.__answer = 1;
    globals.__requests = [];
    globals.__agents = [];
    globals.__unreachable = [];
    globals.__leadingOff = [];
    globals.__slowToAnswer = [];
    globals.__redirects = {};
    globals.__objecting = [];
    shell.openExternal = (url: string) => {
      globals.__opened.push(url);
      return Promise.resolve();
    };
    dialog.showMessageBoxSync = ((...given: unknown[]) => {
      const { message } = given[given.length - 1] as { message: string };
      globals.__asked.push(message);
      files.appendFileSync(askedLog, `${message}\n`);
      return globals.__answer;
    }) as typeof dialog.showMessageBoxSync;
    for (const partition of sitePartitions) {
      // A file a site sends is saved into the test's own folder, so no "save as" window is ever shown.
      session.fromPartition(partition).on('will-download', (_event, item) => {
        item.setSavePath(`${downloads}/${Date.now()}-${item.getFilename()}`);
      });
      session.fromPartition(partition).protocol.handle('https', (request) => {
        globals.__requests.push(request.url);
        globals.__agents.push(`${request.url} ${request.headers.get('user-agent') ?? ''}`);
        if (globals.__unreachable.some((prefix) => request.url.startsWith(prefix))) return Response.error();
        if (globals.__leadingOff.some((prefix) => request.url.startsWith(prefix))) {
          return new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/' } });
        }
        const onward = globals.__redirects[request.url];
        if (onward) return new Response(null, { status: 302, headers: { location: onward } });
        const { host, pathname } = new URL(request.url);
        // Two kinds of made-up address that never show a page: a file the site sends, and one that leads off to another site.
        if (pathname.endsWith('.csv')) {
          return new Response('code,quantity\n000001,2\n', { headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="export.csv"' } });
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
      });
    }
  }, setup);
  return hub;
}
