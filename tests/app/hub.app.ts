/**
 * Drives the real, built hub the way its owner would and checks what it does.
 *
 * Every test starts its own hub with a throw-away profile. The mail program is
 * a stand-in with a made-up mailbox, the sites behind the tabs are made-up
 * pages served from memory, and "open in the normal browser" is only recorded:
 * nothing here reads real mail, loads a real site or sends anything.
 *
 * Run with: npm run test:app   (on Linux without a screen: xvfb-run -a npm run test:app)
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { Frame, Page } from 'playwright-core';
import type { FakeMail } from './fake-mailcraft';
import { TABS } from '../../src/main/tabs';
import { LEAVE, STAY, eventually, launchHub, type Hub, type HubOptions } from './hub';

const mailbox = (): FakeMail[] => [
  { id: 1, from: 'Example Shop <orders@shop.example>', subject: 'Quote request: Jane Example (2 items)', read: false, received: '2026-01-05T01:00:00Z' },
  { id: 2, from: 'orders@shop.example', subject: 'NEW ORDER SL-1001 — $104.50 — Jane Example', read: false, received: '2026-01-05T02:00:00Z' },
  { id: 3, from: 'Payments <notifications@payments.example>', subject: 'Payment of A$104.50 from Jane Example for Example Trading', read: false, received: '2026-01-05T03:00:00Z' },
  { id: 4, from: 'Books <messaging-service@books.example>', subject: 'Xero message delivery failure notification', read: false, received: '2026-01-05T04:00:00Z' },
  // Already read in the mail program: not waiting.
  { id: 5, from: 'orders@shop.example', subject: 'Quote request: Old Customer (1 item)', read: true, received: '2026-01-04T01:00:00Z' },
  // The website's address is only the display name; it really came from somewhere else.
  { id: 6, from: '"orders@shop.example" <someone@elsewhere.example>', subject: 'Quote request: Impostor (9 items)', read: false, received: '2026-01-05T05:00:00Z' },
  // Ordinary mail: counts as unread mail and nothing more.
  { id: 7, from: 'Friend <friend@elsewhere.example>', subject: 'Lunch?', read: false, received: '2026-01-05T06:00:00Z' },
  // From the right address, but the mail server could not confirm it.
  { id: 8, from: 'orders@shop.example', subject: 'Quote request: Doubtful Sender (3 items)', read: false, received: '2026-01-05T07:00:00Z', failedCheck: true },
];

const NO_BADGES = { dashboard: '', website: '', admin: '', xero: '', stripe: '', mail: '', claude: '', gmail: '', calendar: '', drive: '' };
/** The hub looks for mail every 20 seconds; this is long enough to be sure of one look. */
const ONE_LOOK = 30_000;

let hub: Hub;
const start = async (options: HubOptions = {}): Promise<Hub> => {
  hub = await launchHub(options);
  return hub;
};

afterEach(async () => {
  await hub?.dispose();
});

const where = (page: Page): Promise<string | null> => page.locator('#where').textContent();
const titles = async (): Promise<string[]> => (await hub.waiting()).map((row) => `${row.title} | ${row.detail}`);

/**
 * Keeps a page's own code busy for the time given, so that it can answer nothing, and comes back only
 * once the page has stopped answering. (Starting the loop from a timer is not enough: the hub can be
 * asked to quit before the timer has fired, and the page is then not busy at all.)
 */
async function keepBusy(page: Page, forMs: number): Promise<void> {
  void page
    .evaluate((ms) => {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        // Busy.
      }
    }, forMs)
    .catch(() => undefined);
  const answersWithin = (ms: number): Promise<boolean> =>
    Promise.race([page.evaluate(() => true).catch(() => false), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms))]);
  await eventually(async () => expect(await answersWithin(250)).toBe(false), 5000, 0);
}

/** Script for a page that objects to being closed whether or not anything was typed in it, as some sites' pages do. */
const OBJECTS_TO_CLOSING = `window.addEventListener('beforeunload', (event) => { event.preventDefault(); event.returnValue = ''; });`;

/** Makes a made-up site page object to being closed, as a page with a half-typed form does. */
async function leaveUnsaved(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.addEventListener('beforeunload', (event) => {
      event.preventDefault();
      event.returnValue = '';
    });
  });
  // Real typing, so the browser honours the page's objection.
  await page.locator('#notes').click();
  await page.keyboard.type('half-typed');
}

describe('the window', () => {
  test('shows the ten tabs with the Dashboard chosen', async () => {
    await start();
    const chrome = await hub.chrome();
    expect(await chrome.locator('.tab > span:first-child').allTextContents()).toEqual([
      'Dashboard',
      'Website',
      'Admin',
      'Xero',
      'Stripe',
      'Mail',
      'Claude',
      'Gmail',
      'Calendar',
      'Drive',
    ]);
    expect(await chrome.locator('.tab[aria-selected="true"]').getAttribute('data-id')).toBe('dashboard');
    // The Dashboard is not a website, so there is nothing to go back to, reload or open elsewhere.
    for (const id of ['back', 'forward', 'reload', 'home', 'external']) {
      expect(await chrome.locator(`#${id}`).isDisabled(), id).toBe(true);
    }
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 });
    expect(await hub.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.getTitle())).toBe('Slingin Equipment HUB');
  });

  test('every site is opened as the hub starts, without its tab being chosen, so it is up to date when it is', async () => {
    await start();
    await hub.dashboard();
    const starts = TABS.flatMap((tab) => (tab.kind === 'site' ? [tab.url] : []));
    await eventually(async () => expect(new Set(await hub.siteRequests())).toEqual(new Set(starts)));
    // Each once, and the Dashboard is still the tab on show.
    expect((await hub.siteRequests()).length).toBe(starts.length);
    const chrome = await hub.chrome();
    expect(await chrome.locator('.tab[aria-selected="true"]').getAttribute('data-id')).toBe('dashboard');
    // The Mail tab is left until it is chosen: choosing it starts MailCraft.
    expect(hub.app.windows().some((page) => page.url().endsWith('/mail.html'))).toBe(false);
  });

  test('a site out of sight keeps running as if it were on show, so it can keep itself up to date', async () => {
    await start();
    await hub.openTab('xero');
    await hub.openTab('dashboard');
    const sites = await hub.app.evaluate(async ({ webContents }) => {
      const pages = webContents.getAllWebContents().filter((contents) => contents.getURL().startsWith('https://'));
      return Promise.all(
        pages.map(async (contents) => ({
          url: contents.getURL(),
          slowedWhenHidden: contents.getBackgroundThrottling(),
          // Read by the hub, not as the owner.
          seenAs: (await contents.executeJavaScript('document.visibilityState', false)) as string,
        })),
      );
    });
    expect(sites.length).toBe(TABS.filter((tab) => tab.kind === 'site').length);
    for (const site of sites) expect(site, site.url).toEqual({ url: site.url, slowedWhenHidden: false, seenAs: 'visible' });
  });

  test("the Dashboard's cards open the other tabs", async () => {
    await start();
    const dashboard = await hub.dashboard();
    // The page can be reached a moment before it has drawn its list, so wait for the list.
    await eventually(async () =>
      expect(await dashboard.locator('#cards .card strong').allTextContents()).toEqual([
        'Website',
        'Admin',
        'Xero',
        'Stripe',
        'Mail',
        'Claude',
        'Gmail',
        'Calendar',
        'Drive',
      ]),
    );
    // Every card says what its program is for.
    for (const text of await dashboard.locator('#cards .card span').allTextContents()) expect(text.trim()).not.toBe('');
    await dashboard.locator('#cards .card', { hasText: 'Xero' }).click();
    const chrome = await hub.chrome();
    await eventually(async () => expect(await chrome.locator('.tab[aria-selected="true"]').getAttribute('data-id')).toBe('xero'));
    const xero = await hub.page((url) => url.startsWith('https://go.xero.com/'));
    expect(await where(xero)).toBe('go.xero.com/');
  });

  test('the View menu chooses the first nine tabs with the shortcuts 1 to 9; the tenth is chosen from the menu or by clicking', async () => {
    await start();
    const items = await hub.app.evaluate(({ Menu }) => {
      const view = Menu.getApplicationMenu()?.items.find((item) => item.label === 'View');
      return (view?.submenu?.items ?? []).slice(0, 10).map((item) => `${item.label} ${String(item.accelerator ?? 'no shortcut')}`);
    });
    expect(items).toEqual([
      'Dashboard CmdOrCtrl+1',
      'Website CmdOrCtrl+2',
      'Admin CmdOrCtrl+3',
      'Xero CmdOrCtrl+4',
      'Stripe CmdOrCtrl+5',
      'Mail CmdOrCtrl+6',
      'Claude CmdOrCtrl+7',
      'Gmail CmdOrCtrl+8',
      'Calendar CmdOrCtrl+9',
      // 0 is Actual Size, so there is no number left for the tenth tab.
      'Drive no shortcut',
    ]);
    await hub.chooseFromViewMenu('Stripe');
    const chrome = await hub.chrome();
    await eventually(async () => expect(await chrome.locator('.tab[aria-selected="true"]').getAttribute('data-id')).toBe('stripe'));
    await hub.chooseFromViewMenu('Drive');
    await eventually(async () => expect(await chrome.locator('.tab[aria-selected="true"]').getAttribute('data-id')).toBe('drive'));
  });

  test('each tab shows the shortcut that chooses it, and a tab with none shows none', async () => {
    await start();
    const chrome = await hub.chrome();
    const hints = await chrome.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.tab')].map((tab) => `${tab.dataset.id ?? ''} ${tab.querySelector('kbd')?.textContent ?? 'none'}`),
    );
    const key = process.platform === 'darwin' ? '⌘' : 'Ctrl+';
    expect(hints).toEqual([
      `dashboard ${key}1`,
      `website ${key}2`,
      `admin ${key}3`,
      `xero ${key}4`,
      `stripe ${key}5`,
      `mail ${key}6`,
      `claude ${key}7`,
      `gmail ${key}8`,
      `calendar ${key}9`,
      'drive none',
    ]);
  });

  test('zooming changes the page on show and leaves the tab strip alone', async () => {
    await start();
    await hub.dashboard();
    await hub.chooseFromViewMenu('Zoom In');
    await hub.chooseFromViewMenu('Zoom In');
    expect(await hub.zoomOf('/dashboard.html')).toBe(1);
    expect(await hub.zoomOf('/chrome.html')).toBe(0);
    for (let press = 0; press < 10; press += 1) await hub.chooseFromViewMenu('Zoom In');
    expect(await hub.zoomOf('/dashboard.html')).toBe(3);
    for (let press = 0; press < 20; press += 1) await hub.chooseFromViewMenu('Zoom Out');
    expect(await hub.zoomOf('/dashboard.html')).toBe(-3);
    await hub.chooseFromViewMenu('Actual Size');
    expect(await hub.zoomOf('/dashboard.html')).toBe(0);
  });

  test('the tabs never cover the browsing buttons or lose their names, from the widest window down to the narrowest', async () => {
    // Every count showing at its widest: two digits on some tabs and "99+" on Mail.
    const crowded: FakeMail[] = [];
    for (let n = 1; n <= 12; n += 1) {
      crowded.push({ id: n, from: 'orders@shop.example', subject: `Quote request: Customer ${n} (2 items)`, read: false, received: '2026-01-05T01:00:00Z' });
    }
    for (let n = 13; n <= 23; n += 1) {
      crowded.push({ id: n, from: 'notifications@payments.example', subject: `Payment of A$${n}.00 from Customer ${n} for Example Trading`, read: false, received: '2026-01-05T02:00:00Z' });
      crowded.push({ id: n + 100, from: 'messaging-service@books.example', subject: 'Xero message delivery failure notification', read: false, received: '2026-01-05T03:00:00Z' });
    }
    for (let n = 200; n < 300; n += 1) {
      crowded.push({ id: n, from: 'friend@elsewhere.example', subject: `Newsletter ${n}`, read: false, received: '2026-01-05T04:00:00Z' });
    }
    await start({ mails: crowded });
    await eventually(async () =>
      expect(await hub.badges()).toEqual({ ...NO_BADGES, dashboard: '34', admin: '12', xero: '11', stripe: '11', mail: '99+' }),
    );
    const chrome = await hub.chrome();
    const screen = await hub.screenWidth();
    // The narrowest is as narrow as the window lets itself be dragged.
    const narrowest = await hub.narrowestWidth();
    expect(narrowest).toBeGreaterThanOrEqual(900);
    expect(narrowest).toBeLessThanOrEqual(1100);
    const widths = [1440, 1280, 1100, narrowest].filter((width) => width <= screen);
    expect(widths).toContain(narrowest);

    for (const width of widths) {
      await hub.resize(width, 700);
      const strip = await chrome.evaluate(() => {
        const box = (element: Element): { left: number; right: number } => {
          const { left, right } = element.getBoundingClientRect();
          return { left: Math.round(left), right: Math.round(right) };
        };
        const tabs = [...document.querySelectorAll<HTMLElement>('.tab')].map((tab) => {
          const label = tab.querySelector<HTMLElement>('span:first-child')!;
          const badge = tab.querySelector<HTMLElement>('.badge')!;
          return {
            id: tab.dataset.id ?? '',
            ...box(tab),
            labelCut: label.scrollWidth > label.clientWidth || box(label).right > box(tab).right,
            badgeCut: !badge.hidden && box(badge).right > box(tab).right,
          };
        });
        return { tabs, nav: box(document.querySelector('.nav')!), external: box(document.getElementById('external')!), wide: window.innerWidth };
      });
      for (const [index, tab] of strip.tabs.entries()) {
        expect(tab.right, `${tab.id} tab under the buttons at ${width}`).toBeLessThanOrEqual(strip.nav.left);
        expect(tab.labelCut, `${tab.id} tab's name cut short at ${width}`).toBe(false);
        expect(tab.badgeCut, `${tab.id} tab's count cut short at ${width}`).toBe(false);
        const next = strip.tabs[index + 1];
        if (next) expect(tab.right, `${tab.id} tab over the next one at ${width}`).toBeLessThanOrEqual(next.left);
      }
      expect(strip.external.right, `buttons off the edge at ${width}`).toBeLessThanOrEqual(strip.wide);
    }

    // Narrow, the Back button can really be pressed: it is not underneath a tab.
    const website = await hub.openTab('website');
    await website.evaluate(() => {
      location.href = '/products';
    });
    await eventually(async () => expect(await chrome.locator('#back').isDisabled()).toBe(false));
    await chrome.locator('#back').click({ timeout: 5000 });
    await eventually(async () => expect(await where(website)).toBe('slingin.com.au/'));
  });

  test('a second start of the hub does not open a second hub', async () => {
    await start();
    await hub.dashboard();
    await hub.startAgain();
    expect(hub.hasQuit).toBe(false);
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 });
  });
});

describe('what is waiting', () => {
  test('the counts on the tabs match the mailbox', async () => {
    await start({ mails: mailbox() });
    await eventually(async () =>
      expect(await hub.badges()).toEqual({ ...NO_BADGES, dashboard: '5', admin: '3', xero: '1', stripe: '1', mail: '7' }),
    );
  });

  test('the Dashboard lists the waiting items newest first, and only those', async () => {
    await start({ mails: mailbox() });
    await eventually(async () =>
      expect(await hub.waiting()).toEqual([
        {
          kind: 'quote',
          title: 'Quote request',
          detail: 'Doubtful Sender · 3 items',
          caution: 'MailCraft could not confirm who sent this email. Check it before acting on it.',
          practice: false,
          button: 'Open',
        },
        { kind: 'xero-alert', title: 'Xero could not deliver an email', detail: 'Open it to see which address failed', caution: null, practice: false, button: 'Open' },
        { kind: 'payment', title: 'Payment received', detail: 'A$104.50 · Jane Example', caution: null, practice: false, button: 'Open' },
        { kind: 'order', title: 'Order SL-1001', detail: '$104.50 · Jane Example', caution: null, practice: false, button: 'Open' },
        { kind: 'quote', title: 'Quote request', detail: 'Jane Example · 2 items', caution: null, practice: false, button: 'Open' },
      ]),
    );
    const watch = await hub.watchLine();
    expect(watch.state).toBe('watching');
    expect(watch.openButtonShown).toBe(false);
    const dashboard = await hub.dashboard();
    expect(await dashboard.locator('#new-count').textContent()).toBe('5');
  });

  test('with nothing waiting the Dashboard says so and no tab shows a count', async () => {
    await start({ mails: [] });
    await eventually(async () => expect((await hub.watchLine()).text).toContain('Nothing is waiting.'));
    expect(await hub.waiting()).toEqual([]);
    expect(await hub.badges()).toEqual(NO_BADGES);
  });

  test('the hub only reads the mailbox while it watches: it never selects, marks or sends', async () => {
    await start({ mails: mailbox() });
    await eventually(async () => expect((await hub.waiting()).length).toBe(5));
    const methods = new Set(hub.fake.calls.map((call) => call.method));
    expect([...methods].sort()).toEqual(['folder.list', 'mail.get', 'mail.list']);
    expect(hub.fake.mails.filter((mail) => !mail.read).length).toBe(7);
  });

  test('opening an item shows its email in MailCraft, marks it read and takes it off every count', async () => {
    await start({ mails: mailbox() });
    const dashboard = await hub.dashboard();
    await eventually(async () => expect((await hub.waiting()).length).toBe(5));
    await dashboard.locator('#items li.item', { hasText: 'Order SL-1001' }).getByRole('button').click();

    await eventually(async () =>
      expect(await titles()).toEqual([
        'Quote request | Doubtful Sender · 3 items',
        'Xero could not deliver an email | Open it to see which address failed',
        'Payment received | A$104.50 · Jane Example',
        'Quote request | Jane Example · 2 items',
      ]),
    );
    expect(hub.fake.callsTo('mail.select').map((call) => call.params)).toEqual([{ id: 2, elsewhere: true }]);
    expect(hub.fake.callsTo('mail.markRead').map((call) => call.params)).toEqual([{ ids: [2] }]);
    expect(hub.fake.callsTo('ui.focus').length).toBe(1);
    await eventually(async () =>
      expect(await hub.badges()).toEqual({ ...NO_BADGES, dashboard: '4', admin: '2', xero: '1', stripe: '1', mail: '6' }),
    );
    expect(await dashboard.locator('#items-note').textContent()).toBe('');
  });

  test('an email MailCraft could not show stays waiting and unread, and the Dashboard says what is in the way', async () => {
    await start({ mails: mailbox() });
    const dashboard = await hub.dashboard();
    await eventually(async () => expect((await hub.waiting()).length).toBe(5));
    hub.fake.openDialog = 'rules';
    const open = dashboard.locator('#items li.item', { hasText: 'Order SL-1001' }).getByRole('button');
    await open.click();

    await eventually(async () =>
      expect(await dashboard.locator('#items-note').textContent()).toBe(
        'MailCraft could not open that email: A dialog is open in MailCraft. Close it there, then press Open again',
      ),
    );
    expect(hub.fake.callsTo('mail.select')).toEqual([]);
    expect(hub.fake.callsTo('mail.markRead')).toEqual([]);
    expect(hub.fake.mails.find((mail) => mail.id === 2)?.read).toBe(false);
    expect((await hub.waiting()).length).toBe(5);

    // With the dialog closed, the same button opens it.
    hub.fake.openDialog = null;
    await open.click();
    await eventually(async () => expect((await hub.waiting()).length).toBe(4));
    expect(hub.fake.mails.find((mail) => mail.id === 2)?.read).toBe(true);
  });

  test('an email read in MailCraft drops off the list and a new one appears, with the hub left running', async () => {
    await start({ mails: mailbox() });
    await eventually(async () => expect((await hub.waiting()).length).toBe(5));
    hub.fake.mails.find((mail) => mail.id === 3)!.read = true;
    hub.fake.mails.push({ id: 9, from: 'orders@shop.example', subject: 'NEW ORDER SL-1002 — $55.00 — Sam Sample', read: false, received: '2026-01-06T01:00:00Z' });

    await eventually(async () =>
      expect(await titles()).toEqual([
        'Order SL-1002 | $55.00 · Sam Sample',
        'Quote request | Doubtful Sender · 3 items',
        'Xero could not deliver an email | Open it to see which address failed',
        'Order SL-1001 | $104.50 · Jane Example',
        'Quote request | Jane Example · 2 items',
      ]), ONE_LOOK);
    expect(await hub.badges()).toEqual({ ...NO_BADGES, dashboard: '5', admin: '4', xero: '1', mail: '7' });
  });

  test('with MailCraft closed the Dashboard says so, and starts watching by itself once MailCraft is running', async () => {
    await start({ mails: mailbox(), mailcraft: 'closed' });
    await eventually(async () => expect((await hub.watchLine()).state).toBe('off'));
    const closed = await hub.watchLine();
    expect(closed.text).toContain('Not watching: the hub cannot reach MailCraft');
    expect(closed.openButtonShown).toBe(true);
    expect(await hub.waiting()).toEqual([]);
    expect(await hub.badges()).toEqual(NO_BADGES);

    await hub.fake.start(hub.fake.port);
    await hub.fake.writeKeyFile(hub.settingsDir);
    await eventually(async () => expect((await hub.watchLine()).state).toBe('watching'), ONE_LOOK);
    expect((await hub.waiting()).length).toBe(5);
    expect((await hub.watchLine()).openButtonShown).toBe(false);
  });

  test('when MailCraft is quit the last list stays on show, marked as out of date', async () => {
    await start({ mails: mailbox() });
    await eventually(async () => expect((await hub.waiting()).length).toBe(5));
    await hub.fake.stop();
    await hub.fake.removeKeyFile(hub.settingsDir);

    await eventually(async () => expect((await hub.watchLine()).state).toBe('off'), ONE_LOOK);
    expect((await hub.watchLine()).text).toContain('The list below is from the last time it could look.');
    expect((await hub.waiting()).length).toBe(5);
    expect((await hub.badges()).dashboard).toBe('5');
  });

  test('the key is never sent to a program that cannot prove it is MailCraft', async () => {
    await start({ mails: mailbox(), mailcraft: 'impostor' });
    await eventually(async () => expect((await hub.watchLine()).state).toBe('off'));
    const line = await hub.watchLine();
    expect(line.text).toContain('could not prove it is MailCraft');
    // Something is on the port, so starting MailCraft would not help: the button is not offered.
    expect(line.openButtonShown).toBe(false);
    expect(hub.fake.challenges).toBeGreaterThan(0);
    expect(hub.fake.calls).toEqual([]);
    // Not even on the lines that asked for the proof.
    expect(hub.fake.received.join('\n')).not.toContain(hub.fake.key);
    expect(await hub.waiting()).toEqual([]);
  });

  test('a filter left on in MailCraft’s window does not empty the list: the hub says it cannot see the whole inbox', async () => {
    await start({ mails: mailbox() });
    await eventually(async () => expect((await hub.waiting()).length).toBe(5));
    const counts = await hub.badges();
    hub.fake.flaggedOnly = true;

    await eventually(async () => expect((await hub.watchLine()).text).toContain('showing only part of the inbox'), ONE_LOOK);
    expect((await hub.waiting()).length).toBe(5);
    expect(await hub.badges()).toEqual(counts);

    hub.fake.flaggedOnly = false;
    await eventually(async () => expect((await hub.watchLine()).state).toBe('watching'), ONE_LOOK);
    expect((await hub.waiting()).length).toBe(5);
  });

  test('while MailCraft is still searching, the hub does not trust a list that may be short', async () => {
    const mails = mailbox();
    await start({ mails });
    await eventually(async () => expect((await hub.waiting()).length).toBe(5));
    hub.fake.stillSearching = true;
    hub.fake.mails = mails.filter((mail) => mail.id !== 2);

    await eventually(async () => expect((await hub.watchLine()).text).toContain('had not finished searching'), ONE_LOOK);
    expect((await hub.waiting()).length).toBe(5);
  });
});

describe('the test order', () => {
  test('passes every step, shows the practice papers and puts three practice items on the list', async () => {
    await start({ mails: [] });
    const dashboard = await hub.dashboard();
    await dashboard.locator('#run-practice').click();

    await eventually(async () => expect(await dashboard.locator('#practice-result').textContent()).toContain('All 12 steps passed.'));
    expect(await dashboard.locator('#practice-steps .step').count()).toBe(12);
    expect(await dashboard.locator('#practice-steps .step[data-ok="true"]').count()).toBe(12);
    // Three practice papers and the two emails that go with them, none of them sent.
    expect(await dashboard.locator('#practice-papers article.paper').count()).toBe(5);
    expect(await dashboard.locator('#practice-papers .practice', { hasText: 'Not sent' }).count()).toBe(2);
    expect(await dashboard.locator('#practice-papers header strong').allTextContents()).toEqual(
      expect.arrayContaining([expect.stringContaining('TEST-QU-0001'), expect.stringContaining('TEST-INV-0001'), expect.stringContaining('TEST-PO-0001')]),
    );

    const rows = await hub.waiting();
    expect(rows.map((row) => [row.kind, row.practice, row.button])).toEqual(
      expect.arrayContaining([
        ['quote', true, 'Mark as opened'],
        ['payment', true, 'Mark as opened'],
        ['xero-alert', true, 'Mark as opened'],
      ]),
    );
    expect(rows.length).toBe(3);
    await eventually(async () =>
      expect(await hub.badges()).toEqual({ ...NO_BADGES, dashboard: '3', admin: '1', xero: '1', stripe: '1' }),
    );
  });

  test("what the customer is shown never carries the supplier's prices, and the other way round", async () => {
    await start({ mails: [] });
    const dashboard = await hub.dashboard();
    await dashboard.locator('#run-practice').click();
    await eventually(async () => expect(await dashboard.locator('#practice-papers article.paper').count()).toBe(5));

    const papers = await dashboard.locator('#practice-papers article.paper').evaluateAll((boxes) =>
      boxes.map((box) => ({ head: box.querySelector('header strong')?.textContent ?? '', text: box.textContent ?? '' })),
    );
    const money = (text: string): string[] => text.match(/\$[\d,]+\.\d{2}/g) ?? [];
    const customerSide = papers.filter((paper) => /TEST-QU|TEST-INV|customer/i.test(paper.head));
    const supplierSide = papers.filter((paper) => /TEST-PO|supplier/i.test(paper.head));
    expect(customerSide.length).toBeGreaterThanOrEqual(2);
    expect(supplierSide.length).toBeGreaterThanOrEqual(1);
    const customerFigures = new Set(customerSide.flatMap((paper) => money(paper.text)));
    const supplierFigures = new Set(supplierSide.flatMap((paper) => money(paper.text)));
    expect(customerFigures.size).toBeGreaterThan(0);
    expect(supplierFigures.size).toBeGreaterThan(0);
    expect([...customerFigures].filter((figure) => supplierFigures.has(figure))).toEqual([]);
  });

  test('marking the practice items as opened takes them off the counts without touching MailCraft', async () => {
    await start({ mails: [] });
    const dashboard = await hub.dashboard();
    await dashboard.locator('#run-practice').click();
    await eventually(async () => expect((await hub.waiting()).length).toBe(3));

    for (let left = 3; left > 0; left -= 1) {
      await dashboard.locator('#items li.item button').first().click();
      await eventually(async () => expect((await hub.waiting()).length).toBe(left - 1));
    }
    await eventually(async () => expect(await hub.badges()).toEqual(NO_BADGES));
    expect(hub.fake.callsTo('mail.select')).toEqual([]);
    expect(hub.fake.callsTo('mail.markRead')).toEqual([]);
  });

  test('a second run replaces the practice items instead of adding three more', async () => {
    await start({ mails: [] });
    const dashboard = await hub.dashboard();
    await dashboard.locator('#run-practice').click();
    await eventually(async () => expect((await hub.waiting()).length).toBe(3));
    await eventually(async () => expect(await dashboard.locator('#run-practice').isDisabled()).toBe(false));
    await dashboard.locator('#run-practice').click();
    await eventually(async () => expect(await dashboard.locator('#run-practice').isDisabled()).toBe(false));
    expect((await hub.waiting()).length).toBe(3);
    expect((await hub.badges()).dashboard).toBe('3');
  });

  test('the test notification button reports what the computer said', async () => {
    await start({ mails: [] });
    const dashboard = await hub.dashboard();
    await dashboard.locator('#test-alert').click();
    await eventually(async () => expect(await dashboard.locator('#test-result').textContent()).not.toBe('Sending…'));
    expect(await dashboard.locator('#test-result').textContent()).toMatch(
      /^(Sent\. A banner should have appeared|Sent, but the computer has not said|This computer cannot show notifications|The computer refused the notification)/,
    );
    expect(await dashboard.locator('#test-alert').isDisabled()).toBe(false);
  });
});

describe('the site tabs', () => {
  test('a site tab shows its site with the browsing buttons ready', async () => {
    await start();
    const website = await hub.openTab('website');
    expect(await where(website)).toBe('slingin.com.au/');
    const chrome = await hub.chrome();
    await eventually(async () => {
      expect(await chrome.locator('#reload').isDisabled()).toBe(false);
      expect(await chrome.locator('#home').isDisabled()).toBe(false);
      expect(await chrome.locator('#external').isDisabled()).toBe(false);
      expect(await chrome.locator('#back').isDisabled()).toBe(true);
      expect(await chrome.locator('#forward').isDisabled()).toBe(true);
    });
  });

  test('each tab opens on its own program', async () => {
    await start();
    expect(await where(await hub.openTab('admin'))).toBe('slingin.com.au/admin');
    expect(await where(await hub.openTab('xero'))).toBe('go.xero.com/');
    expect(await where(await hub.openTab('stripe'))).toBe('dashboard.stripe.com/');
    expect(await where(await hub.openTab('claude'))).toBe('claude.ai/');
    expect(await where(await hub.openTab('gmail'))).toBe('mail.google.com/mail/u/0/');
    expect(await where(await hub.openTab('calendar'))).toBe('calendar.google.com/calendar/u/0/r');
    expect(await where(await hub.openTab('drive'))).toBe('drive.google.com/drive/u/0/my-drive');
  });

  test("a site's pages cannot reach the hub's controls; the hub's own pages can", async () => {
    await start();
    const website = await hub.openTab('website');
    expect(await website.evaluate(() => typeof (window as unknown as { hub?: unknown }).hub)).toBe('undefined');
    expect(await website.evaluate(() => typeof (window as unknown as { require?: unknown }).require)).toBe('undefined');
    expect(await website.evaluate(() => typeof (window as unknown as { process?: unknown }).process)).toBe('undefined');
    const dashboard = await hub.dashboard();
    expect(await dashboard.evaluate(() => typeof window.hub.select)).toBe('function');
    // Even the hub's own pages get the eleven controls and nothing else.
    expect(await dashboard.evaluate(() => typeof (window as unknown as { require?: unknown }).require)).toBe('undefined');
  });

  test('a site sees an ordinary browser, not the hub', async () => {
    await start();
    const website = await hub.openTab('website');
    const userAgent = await website.evaluate(() => navigator.userAgent);
    expect(userAgent).toMatch(/Chrome\/\d+/);
    expect(userAgent).not.toMatch(/electron|slingin/i);
  });

  test('the tab strip is told the address of the page on show, and nothing for the hub’s own pages', async () => {
    await start();
    const chrome = await hub.chrome();
    const address = (): Promise<string> => chrome.evaluate(async () => (await window.hub.getState()).address);
    expect(await address()).toBe('');
    const xero = await hub.openTab('xero');
    expect(await address()).toBe('https://go.xero.com/');
    await xero.evaluate(() => {
      location.href = '/invoices';
    });
    await eventually(async () => expect(await address()).toBe('https://go.xero.com/invoices'));
    await hub.openTab('dashboard');
    expect(await address()).toBe('');
  });

  test('links inside the site stay in the tab, and Back, Forward and Home work', async () => {
    await start();
    const website = await hub.openTab('website');
    const chrome = await hub.chrome();
    await website.evaluate(() => {
      location.href = '/products/chain-sling';
    });
    await eventually(async () => expect(await where(website)).toBe('slingin.com.au/products/chain-sling'));
    expect(await hub.opened()).toEqual([]);

    await eventually(async () => expect(await chrome.locator('#back').isDisabled()).toBe(false));
    await chrome.locator('#back').click();
    await eventually(async () => expect(await where(website)).toBe('slingin.com.au/'));
    await eventually(async () => expect(await chrome.locator('#forward').isDisabled()).toBe(false));
    await chrome.locator('#forward').click();
    await eventually(async () => expect(await where(website)).toBe('slingin.com.au/products/chain-sling'));
    await chrome.locator('#home').click();
    await eventually(async () => expect(await where(website)).toBe('slingin.com.au/'));
  });

  test('a link to another site opens in the normal browser and the tab stays where it was', async () => {
    await start();
    const website = await hub.openTab('website');
    await website.evaluate(() => {
      location.href = 'https://elsewhere.example/page?x=1';
    });
    await eventually(async () => expect(await hub.opened()).toEqual(['https://elsewhere.example/page?x=1']));
    expect(website.url()).toBe('https://slingin.com.au/');
    expect(await where(website)).toBe('slingin.com.au/');
  });

  test('a look-alike address is treated as another site', async () => {
    await start();
    const website = await hub.openTab('website');
    for (const address of ['https://slingin.com.au.elsewhere.example/', 'https://notslingin.com.au/', 'http://slingin.com.au/']) {
      await website.evaluate((url) => {
        location.href = url;
      }, address);
    }
    await eventually(async () => expect(website.url()).toBe('https://slingin.com.au/'));
    const requested = new Set((await hub.siteRequests()).map((url) => new URL(url).host));
    for (const host of ['slingin.com.au.elsewhere.example', 'notslingin.com.au']) expect(requested.has(host), host).toBe(false);
    expect((await hub.siteRequests()).filter((url) => url.startsWith('http:'))).toEqual([]);
  });

  test('an email link opens the mail program; a link to a file on the computer goes nowhere', async () => {
    await start();
    const website = await hub.openTab('website');
    await website.evaluate(() => {
      location.href = 'mailto:someone@elsewhere.example';
    });
    await eventually(async () => expect(await hub.opened()).toEqual(['mailto:someone@elsewhere.example']));
    await website.evaluate(() => {
      location.href = 'file:///etc/hosts';
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await hub.opened()).toEqual([]);
    expect(website.url()).toBe('https://slingin.com.au/');
  });

  test('"Open in browser" hands the page on show to the normal browser', async () => {
    await start();
    const website = await hub.openTab('website');
    await website.evaluate(() => {
      location.href = '/contact';
    });
    await eventually(async () => expect(await where(website)).toBe('slingin.com.au/contact'));
    const chrome = await hub.chrome();
    await chrome.locator('#external').click();
    await eventually(async () => expect(await hub.opened()).toEqual(['https://slingin.com.au/contact']));
  });

  test('a request that is not one of the five page buttons does nothing', async () => {
    await start();
    const website = await hub.openTab('website');
    const chrome = await hub.chrome();
    await chrome.evaluate(() => {
      const send = window.hub.nav as (action: string) => void;
      for (const action of ['sideways', 'External', '']) send(action);
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await hub.opened()).toEqual([]);
    expect(await where(website)).toBe('slingin.com.au/');
  });

  test('a page cannot flood the normal browser, and the owner can still use "Open in browser"', async () => {
    await start();
    const website = await hub.openTab('website');
    for (let attempt = 1; attempt <= 9; attempt += 1) {
      await website.evaluate((n) => {
        location.href = `https://elsewhere.example/${n}`;
      }, attempt);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await hub.opened()).toEqual([1, 2, 3, 4, 5].map((n) => `https://elsewhere.example/${n}`));
    const chrome = await hub.chrome();
    await chrome.locator('#external').click();
    await eventually(async () => expect(await hub.opened()).toEqual(['https://slingin.com.au/']));
  });

  test('a pop-up for the same program opens in its own window, kept on that program', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await xero.evaluate(() => {
      window.open('https://login.xero.com/identity', '_blank');
    });
    await eventually(async () => expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 1 }));
    const popup = await hub.page((url) => url.startsWith('https://login.xero.com/'));
    expect(await where(popup)).toBe('login.xero.com/identity');
    expect(await popup.evaluate(() => typeof (window as unknown as { hub?: unknown }).hub)).toBe('undefined');
    // The pop-up is held to the same rules as the tab that opened it.
    await popup.evaluate(() => {
      location.href = 'https://elsewhere.example/from-popup';
    });
    await eventually(async () => expect(await hub.opened()).toEqual(['https://elsewhere.example/from-popup']));
    expect(popup.url()).toBe('https://login.xero.com/identity');
    const shape = await hub.app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows();
      return window ? { fullscreen: window.isFullScreen(), kiosk: window.isKiosk(), onTop: window.isAlwaysOnTop(), closable: window.isClosable() } : null;
    });
    expect(shape).toEqual({ fullscreen: false, kiosk: false, onTop: false, closable: true });
  });

  test('a pop-up for another site goes to the normal browser instead of opening a window', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await xero.evaluate(() => {
      window.open('https://elsewhere.example/advert', '_blank', 'fullscreen=yes,alwaysOnTop=yes');
    });
    await eventually(async () => expect(await hub.opened()).toEqual(['https://elsewhere.example/advert']));
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 });
  });

  test('the hub opens no more than eight pop-up windows; any more open in the normal browser rather than doing nothing', async () => {
    await start();
    const xero = await hub.openTab('xero');
    for (let n = 1; n <= 11; n += 1) {
      await xero.evaluate((index) => {
        window.open(`https://go.xero.com/popup/${index}`, '_blank');
      }, n);
    }
    await eventually(async () => expect((await hub.windowCounts()).popups).toBe(8));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 8 });
    expect(await hub.opened()).toEqual(['https://go.xero.com/popup/9', 'https://go.xero.com/popup/10', 'https://go.xero.com/popup/11']);
  });

  test('a site that cannot be reached shows the hub’s own page, and Reload tries the same address again', async () => {
    await start({ sites: { unreachable: ['https://go.xero.com/'] } });
    const xero = await hub.openTab('xero');
    await eventually(async () => expect(await xero.locator('h1').textContent()).toBe('Xero could not be loaded'));
    const chrome = await hub.chrome();
    await chrome.locator('#external').click();
    await eventually(async () => expect(await hub.opened()).toEqual(['https://go.xero.com/']));

    await hub.setUnreachable([]);
    await chrome.locator('#reload').click();
    await eventually(async () => expect(await where(xero)).toBe('go.xero.com/'));
  });

  test('"Try again" on that page loads the address that failed', async () => {
    await start();
    const website = await hub.openTab('website');
    await hub.setUnreachable(['https://slingin.com.au/products']);
    await website.evaluate(() => {
      location.href = '/products/shackles';
    });
    await eventually(async () => expect(await website.locator('h1').textContent()).toBe('Website could not be loaded'));
    await hub.setUnreachable([]);
    await website.getByRole('link', { name: 'Try again' }).click();
    await eventually(async () => expect(await where(website)).toBe('slingin.com.au/products/shackles'));
  });

  test('Website and Admin share one sign-in', async () => {
    await start();
    const website = await hub.openTab('website');
    await website.evaluate(() => {
      document.cookie = 'signed-in=yes; path=/; max-age=3600; Secure';
    });
    const admin = await hub.openTab('admin');
    expect(await admin.evaluate(() => document.cookie)).toContain('signed-in=yes');
  });

  test('a site may not use the camera, the location or notifications', async () => {
    await start();
    const website = await hub.openTab('website');
    const answers = await website.evaluate(async () => {
      const notifications = await Notification.requestPermission();
      const location = await new Promise<string>((resolve) => {
        navigator.geolocation.getCurrentPosition(
          () => resolve('allowed'),
          (error) => resolve(error.code === error.PERMISSION_DENIED ? 'denied' : `error ${error.code}`),
        );
      });
      const camera = await navigator.mediaDevices.getUserMedia({ video: true }).then(
        () => 'allowed',
        (error: Error) => error.name,
      );
      return { notifications, location, camera };
    });
    expect(answers).toEqual({ notifications: 'denied', location: 'denied', camera: 'NotAllowedError' });
  });

  test('a site is not told it may use things it never asked for', async () => {
    await start();
    const website = await hub.openTab('website');
    const told = await website.evaluate(async () => {
      const state = async (name: string): Promise<string> => {
        try {
          return (await navigator.permissions.query({ name: name as PermissionName })).state;
        } catch {
          return 'not offered';
        }
      };
      const names = ['notifications', 'geolocation', 'camera', 'microphone', 'clipboard-read', 'local-fonts', 'window-management', 'idle-detection', 'midi'];
      const states: Record<string, string> = {};
      for (const name of names) states[name] = await state(name);
      const fonts =
        'queryLocalFonts' in window
          ? await (window as unknown as { queryLocalFonts(): Promise<unknown[]> }).queryLocalFonts().then(
              (found) => found.length,
              () => 0,
            )
          : 0;
      return { notification: Notification.permission, states, fonts };
    });
    expect(told.notification).toBe('denied');
    expect(Object.entries(told.states).filter(([, state]) => state === 'granted')).toEqual([]);
    expect(told.fonts).toBe(0);
  });

  test('a site may still copy to the clipboard and go full screen', async () => {
    await start();
    const website = await hub.openTab('website');
    await website.locator('#notes').click();
    const allowed = await website.evaluate(async () => ({
      copied: await navigator.clipboard.writeText('copied by the page').then(
        () => true,
        () => false,
      ),
      fullScreenOffered: document.fullscreenEnabled,
    }));
    expect(allowed).toEqual({ copied: true, fullScreenOffered: true });
  });

  test("the hub's own pages cannot be sent somewhere else", async () => {
    await start();
    const dashboard = await hub.dashboard();
    await dashboard.evaluate(() => {
      location.href = 'https://elsewhere.example/takeover';
    });
    await eventually(async () => expect(await hub.opened()).toEqual(['https://elsewhere.example/takeover']));
    expect(dashboard.url()).toMatch(/\/dashboard\.html$/);
    await dashboard.evaluate(() => {
      window.open('https://elsewhere.example/window');
    });
    await eventually(async () => expect(await hub.opened()).toEqual(['https://elsewhere.example/window']));
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 });

    const chrome = await hub.chrome();
    await chrome.evaluate(() => {
      location.href = 'https://elsewhere.example/strip';
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(chrome.url()).toMatch(/\/chrome\.html$/);
    expect(await chrome.locator('.tab').count()).toBe(10);
  });
});

describe('the Google tabs', () => {
  const GMAIL = 'https://mail.google.com/mail/u/0/';
  const GMAIL_SIGN_IN = `https://accounts.google.com/ServiceLogin?service=mail&continue=${encodeURIComponent(GMAIL)}`;
  const SALES_PAGE = 'https://workspace.google.com/intl/en-US/gmail/';

  test('Gmail, Calendar and Drive share one sign-in', async () => {
    await start();
    const gmail = await hub.openTab('gmail');
    await gmail.evaluate(() => {
      document.cookie = 'signed-in=yes; domain=google.com; path=/; max-age=3600; Secure';
    });
    expect(await (await hub.openTab('calendar')).evaluate(() => document.cookie)).toContain('signed-in=yes');
    expect(await (await hub.openTab('drive')).evaluate(() => document.cookie)).toContain('signed-in=yes');
  });

  test('a Google tab tells Google what the hub really is, while the other tabs still look like an ordinary browser', async () => {
    await start();
    const gmail = await hub.openTab('gmail');
    const said = await gmail.evaluate(() => navigator.userAgent);
    // Google turns away a sign-in from anything that claims to be a browser it is not.
    expect(said).toMatch(/Chrome\/\d+/);
    expect(said).toMatch(/Electron\/\d+/);
    expect((await hub.siteAgents()).filter((line) => line.startsWith(`${GMAIL} `))).toEqual([`${GMAIL} ${said}`]);

    const xero = await hub.openTab('xero');
    expect(await xero.evaluate(() => navigator.userAgent)).not.toMatch(/electron|slingin/i);
    const sentToXero = (await hub.siteAgents()).filter((line) => line.startsWith('https://go.xero.com/ '));
    expect(sentToXero).toHaveLength(1);
    expect(sentToXero[0]).not.toMatch(/electron|slingin/i);
  });

  test('a window a Google tab opens is kept to Google’s own places like the tab', async () => {
    await start();
    const drive = await hub.openTab('drive');
    await drive.evaluate(() => {
      window.open('https://docs.google.com/document/d/made-up/edit', '_blank');
    });
    const popup = await hub.page((url) => url === 'https://docs.google.com/document/d/made-up/edit');
    expect(await where(popup)).toBe('docs.google.com/document/d/made-up/edit');
    await popup.evaluate(() => {
      location.href = 'https://script.google.com/macros/s/somebody-elses/exec';
    });
    await eventually(async () => expect(await hub.opened()).toEqual(['https://script.google.com/macros/s/somebody-elses/exec']));
    expect(popup.url()).toBe('https://docs.google.com/document/d/made-up/edit');
  });

  test('whatever a request in the Google sign-in says it is, it leaves saying what the hub really is; other sign-ins are left alone', async () => {
    // A window a page opens takes the hub-wide, ordinary-browser words, not its tab's. The made-up
    // sites cannot show what really leaves for the internet, so a small real server on this computer does.
    const heard: string[] = [];
    const server = createServer((request, response) => {
      heard.push(`${request.url ?? ''} ${request.headers['user-agent'] ?? ''}`);
      response.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      await start();
      const gmail = await hub.openTab('gmail');
      const inTab = await gmail.evaluate(() => navigator.userAgent);
      const { port } = server.address() as AddressInfo;
      await hub.app.evaluate(
        async ({ session }, base) => {
          for (const partition of ['persist:google', 'persist:xero']) {
            await session.fromPartition(partition).fetch(`${base}/${partition}`, { headers: { 'User-Agent': 'OrdinaryBrowser/1.0' } });
          }
        },
        `http://127.0.0.1:${port}`,
      );
      expect(heard).toEqual([`/persist:google ${inTab}`, '/persist:xero OrdinaryBrowser/1.0']);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test('with nobody signed in, Google sends the tab to its sales pages; the tab shows Google’s sign-in page instead', async () => {
    await start({ sites: { redirects: { [GMAIL]: SALES_PAGE } } });
    const gmail = await hub.openTab('gmail');
    await eventually(async () => expect(gmail.url()).toBe(GMAIL_SIGN_IN));
    expect(await where(gmail)).toBe('accounts.google.com/ServiceLogin');
    // The sales page is not handed to the normal browser either: it was never what the owner asked for.
    expect(await hub.opened()).toEqual([]);
    expect(await hub.siteRequests()).not.toContain(SALES_PAGE);
  });

  test('the same goes for a tab already open that Google turns away, as when the sign-in has run out', async () => {
    await start();
    const gmail = await hub.openTab('gmail');
    expect(await where(gmail)).toBe('mail.google.com/mail/u/0/');
    await gmail.evaluate((sales) => {
      location.href = sales;
    }, SALES_PAGE);
    await eventually(async () => expect(gmail.url()).toBe(GMAIL_SIGN_IN));
    expect(await hub.opened()).toEqual([]);
  });

  test('a sign-in passes through Google’s other sign-in places and ends in the tab, with nothing handed to the normal browser', async () => {
    await start();
    // The hops a real sign-in makes once the password is in: YouTube's and the Australian sign-in set their own cookies on the way back.
    await hub.setRedirects({
      'https://accounts.google.com/CheckCookie?continue=gmail': 'https://accounts.youtube.com/accounts/SetSID?next=au',
      'https://accounts.youtube.com/accounts/SetSID?next=au': 'https://accounts.google.com.au/accounts/SetSID?next=gmail',
      'https://accounts.google.com.au/accounts/SetSID?next=gmail': 'https://mail.google.com/accounts/SetOSID?next=inbox',
      'https://mail.google.com/accounts/SetOSID?next=inbox': 'https://mail.google.com/mail/u/0/#inbox',
    });
    const gmail = await hub.openTab('gmail');
    await gmail.evaluate(() => {
      location.href = 'https://accounts.google.com/ServiceLogin?service=mail';
    });
    await eventually(async () => expect(await where(gmail)).toBe('accounts.google.com/ServiceLogin'));
    await gmail.evaluate(() => {
      location.href = 'https://accounts.google.com/CheckCookie?continue=gmail';
    });
    await eventually(async () => expect(gmail.url()).toBe('https://mail.google.com/mail/u/0/#inbox'));
    expect(await where(gmail)).toBe('mail.google.com/mail/u/0/');
    const asked = await hub.siteRequests();
    expect(asked).toContain('https://accounts.youtube.com/accounts/SetSID?next=au');
    expect(asked).toContain('https://accounts.google.com.au/accounts/SetSID?next=gmail');
    expect(await hub.opened()).toEqual([]);
  });

  test('a sign-in page that itself leads to the sales pages is not gone round for ever', async () => {
    await start({ sites: { redirects: { [GMAIL]: SALES_PAGE, [GMAIL_SIGN_IN]: SALES_PAGE } } });
    await (await hub.chrome()).locator('.tab[data-id="gmail"]').click();
    // After a few tries the hub stops, and the page Google insists on goes to the normal browser like any other site's.
    await eventually(async () => expect(await hub.opened()).toEqual([SALES_PAGE]));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const tries = (await hub.siteRequests()).filter((url) => url === GMAIL_SIGN_IN).length;
    expect(tries).toBeGreaterThanOrEqual(1);
    expect(tries).toBeLessThanOrEqual(3);
    expect(await hub.opened()).toEqual([]);
  });

  test('a page anyone could have written on Google’s sites opens in the normal browser, not in the tab', async () => {
    await start();
    const drive = await hub.openTab('drive');
    await drive.evaluate(() => {
      location.href = 'https://sites.google.com/view/somebody-elses-page';
    });
    await eventually(async () => expect(await hub.opened()).toEqual(['https://sites.google.com/view/somebody-elses-page']));
    expect(await where(drive)).toBe('drive.google.com/drive/u/0/my-drive');
  });

  test('a link in an email opens in the normal browser', async () => {
    await start();
    const gmail = await hub.openTab('gmail');
    await gmail.evaluate(() => {
      window.open('https://www.google.com/url?q=https://supplier.example/quote', '_blank');
    });
    await eventually(async () => expect(await hub.opened()).toEqual(['https://www.google.com/url?q=https://supplier.example/quote']));
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 });
  });
});

describe('windows a page opens', () => {
  /** Puts a frame from another site inside the page, as an advert or a chat widget would be. */
  async function frameFromElsewhere(page: Page): Promise<Frame> {
    await page.evaluate(() => {
      const frame = document.createElement('iframe');
      frame.src = 'https://widgets.example/frame';
      document.body.append(frame);
    });
    return eventually(() => {
      const found = page.frames().find((frame) => frame.url() === 'https://widgets.example/frame');
      if (!found) throw new Error('the frame from the other site has not loaded');
      return found;
    });
  }

  /** Every hub window that is showing the bait a frame tried to plant, as "address of origin". */
  const baitOnShow = (): Promise<string[]> =>
    hub.app.evaluate(async ({ BrowserWindow }) => {
      const seen = await Promise.all(
        BrowserWindow.getAllWindows().map((window) =>
          window.webContents.executeJavaScript('document.querySelector("#bait") ? location.href + " of " + origin : ""').catch(() => ''),
        ),
      );
      return seen.filter((found) => found !== '');
    });

  test('a window a page opens looks like the same ordinary browser as its tab', async () => {
    await start();
    const xero = await hub.openTab('xero');
    const inTab = await xero.evaluate(() => navigator.userAgent);
    await xero.evaluate(() => {
      window.open('https://go.xero.com/report', '_blank');
    });
    const popup = await hub.page((url) => url === 'https://go.xero.com/report');
    expect(await popup.evaluate(() => navigator.userAgent)).toBe(inTab);
    const sent = (await hub.siteAgents()).filter((line) => line.startsWith('https://go.xero.com/report '));
    expect(sent).toEqual([`https://go.xero.com/report ${inTab}`]);
  });

  test('a document the page makes itself, such as a PDF or a preview, opens in a window', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await xero.evaluate(() => {
      const made = URL.createObjectURL(new Blob(['<!doctype html><h1 id="made">Invoice preview</h1>'], { type: 'text/html' }));
      window.open(made, '_blank');
    });
    const popup = await hub.page((url) => url.startsWith('blob:https://go.xero.com/'));
    expect(await popup.locator('#made').textContent()).toBe('Invoice preview');
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 1 });
  });

  test('a page may still open an empty window and write a preview into it itself', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await xero.evaluate(() => {
      const made = window.open('about:blank');
      made?.document.write('<title>Print preview</title><h1 id="made">Invoice preview</h1>');
      made?.document.close();
    });
    const popup = await hub.page((url) => url === 'about:blank');
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 1 });
    expect(await popup.locator('#made').textContent()).toBe('Invoice preview');
  });

  test('a document made by a frame from another site does not', async () => {
    await start();
    const xero = await hub.openTab('xero');
    const frame = await frameFromElsewhere(xero);
    await frame.evaluate(() => {
      const made = URL.createObjectURL(new Blob(['<!doctype html><h1 id="bait">Enter your password</h1>'], { type: 'text/html' }));
      window.open(made, '_blank');
    });
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 });
    expect(await hub.opened()).toEqual([]);
  });

  test('a frame from another site cannot open a hub window and fill it with a page of its own', async () => {
    await start();
    const xero = await hub.openTab('xero');
    const frame = await frameFromElsewhere(xero);
    await frame.evaluate(() => {
      const made = window.open('about:blank');
      made?.document.write('<title>Xero | Log in</title><h1 id="bait">Session expired. Enter your password</h1>');
    });
    // Nothing of the frame's making is left on show.
    await eventually(async () => expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 }));
    expect(await baitOnShow()).toEqual([]);
  });

  test('nor can it open one of the program’s own pages and then put its own in its place', async () => {
    await start();
    const xero = await hub.openTab('xero');
    const frame = await frameFromElsewhere(xero);
    await frame.evaluate(() => {
      const made = window.open('https://go.xero.com/report');
      if (!made) return;
      // Once the real page is showing, swap it for an empty one that this frame may write into.
      setTimeout(() => {
        made.location.href = 'about:blank';
        const timer = setInterval(() => {
          try {
            made.document.body.innerHTML = '<h1 id="bait">Session expired. Enter your password</h1>';
            clearInterval(timer);
          } catch {
            // Not this frame's to write into yet.
          }
        }, 50);
      }, 300);
    });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(await baitOnShow()).toEqual([]);
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 });
  });

  test('nor can it take over a window the program itself opened', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await xero.evaluate(() => {
      window.open('https://go.xero.com/report', 'report');
    });
    await hub.page((url) => url === 'https://go.xero.com/report');
    const frame = await frameFromElsewhere(xero);
    await frame.evaluate(() => {
      // The same name reaches the window the page opened; an empty page there would be this frame's to write into.
      const taken = window.open('about:blank', 'report');
      if (!taken) return;
      const timer = setInterval(() => {
        try {
          taken.document.body.innerHTML = '<h1 id="bait">Session expired. Enter your password</h1>';
          clearInterval(timer);
        } catch {
          // Not this frame's to write into yet.
        }
      }, 50);
    });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    // Whatever is still on show is the program's own page, never the frame's.
    expect(await baitOnShow()).toEqual([]);
  });

  test('a new window that only led off to another site does not stay open and empty', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await xero.evaluate(() => {
      window.open('https://go.xero.com/leaving/help', '_blank');
    });
    await eventually(async () => expect(await hub.opened()).toEqual(['https://elsewhere.example/help']));
    await eventually(async () => expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 }));
  });

  test('nor does a window opened empty and then sent to another site, as a sign-in with another company starts', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await xero.evaluate(() => {
      const opened = window.open('', '_blank');
      setTimeout(() => {
        if (opened) opened.location.href = 'https://elsewhere.example/sign-in';
      }, 300);
    });
    await eventually(async () => expect(await hub.opened()).toEqual(['https://elsewhere.example/sign-in']));
    await eventually(async () => expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 }));
  });

  test('a window the page has written something into stays open when it is then sent to another site', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await xero.evaluate(() => {
      const opened = window.open('', '_blank');
      if (!opened) return;
      opened.document.body.innerHTML = '<h1 id="made">Invoice preview</h1>';
      setTimeout(() => {
        opened.location.href = 'https://elsewhere.example/help';
      }, 300);
    });
    await eventually(async () => expect(await hub.opened()).toEqual(['https://elsewhere.example/help']));
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 1 });
  });

  test('a new window that only started a download does not stay open and empty', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await xero.evaluate(() => {
      window.open('https://go.xero.com/reports/export.csv', '_blank');
    });
    await eventually(async () => expect(await hub.siteRequests()).toContain('https://go.xero.com/reports/export.csv'));
    await eventually(async () => expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 }));
  });

  test('a window that has shown a page stays open when a download starts from it', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await xero.evaluate(() => {
      window.open('https://go.xero.com/report', '_blank');
    });
    const popup = await hub.page((url) => url === 'https://go.xero.com/report');
    await popup.evaluate(() => {
      location.href = '/reports/export.csv';
    });
    await eventually(async () => expect(await hub.siteRequests()).toContain('https://go.xero.com/reports/export.csv'));
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 1 });
    expect(await where(popup)).toBe('go.xero.com/report');
  });
});

describe('a page that cannot be loaded', () => {
  const failure = (page: Page): Promise<string | null> => page.locator('h1').textContent();

  test('Back returns to the page before the failure, not round to the failure again', async () => {
    await start();
    const website = await hub.openTab('website');
    const chrome = await hub.chrome();
    await website.evaluate(() => {
      location.href = '/products';
    });
    await eventually(async () => expect(await where(website)).toBe('slingin.com.au/products'));
    await hub.setUnreachable(['https://slingin.com.au/products/gone']);
    await website.evaluate(() => {
      location.href = '/products/gone';
    });
    await eventually(async () => expect(await failure(website)).toBe('Website could not be loaded'));

    await chrome.locator('#back').click();
    await eventually(async () => expect(await where(website)).toBe('slingin.com.au/products'));
    await chrome.locator('#back').click();
    await eventually(async () => expect(await where(website)).toBe('slingin.com.au/'));
  });

  test('trying again while it still fails does not pile up pages to go Back through', async () => {
    await start();
    const website = await hub.openTab('website');
    const chrome = await hub.chrome();
    const tries = async (): Promise<number> => (await hub.siteRequests()).filter((url) => url === 'https://slingin.com.au/products/gone').length;
    await hub.setUnreachable(['https://slingin.com.au/products/gone']);
    await website.evaluate(() => {
      location.href = '/products/gone';
    });
    await eventually(async () => expect(await failure(website)).toBe('Website could not be loaded'));
    for (const expected of [2, 3]) {
      await chrome.locator('#reload').click();
      await eventually(async () => expect(await tries()).toBe(expected));
      await eventually(async () => expect(await failure(website)).toBe('Website could not be loaded'));
    }

    // It works again: one Reload shows it, one Back leaves it, and no stale failure is left either side.
    await hub.setUnreachable([]);
    await chrome.locator('#reload').click();
    await eventually(async () => expect(await where(website)).toBe('slingin.com.au/products/gone'));
    await eventually(async () => expect(await chrome.locator('#forward').isDisabled()).toBe(true));
    await chrome.locator('#back').click();
    await eventually(async () => expect(await where(website)).toBe('slingin.com.au/'));
    await eventually(async () => expect(await chrome.locator('#back').isDisabled()).toBe(true));
  });

  test('when a tab’s very first page fails, Back is not offered', async () => {
    await start({ sites: { unreachable: ['https://go.xero.com/'] } });
    const xero = await hub.openTab('xero');
    const chrome = await hub.chrome();
    await eventually(async () => expect(await failure(xero)).toBe('Xero could not be loaded'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await chrome.locator('#back').isDisabled()).toBe(true);
  });

  test('an address far too long to show does not bring the hub down', async () => {
    // Capped, so that a hub which runs away stops at once instead of filling the machine.
    await start({ memoryLimitMb: 300 });
    const xero = await hub.openTab('xero');
    await hub.setUnreachable(['https://go.xero.com/broken']);
    await xero.evaluate(() => {
      location.href = `/broken?${'&'.repeat(240_000)}`;
    });
    await eventually(async () => expect(await failure(xero)).toBe('Xero could not be loaded'), 20_000);
    expect(hub.hasQuit).toBe(false);

    // "Try again" cannot carry an address that long, so it leads to the tab's first page.
    await xero.getByRole('link', { name: 'Try again' }).click();
    await eventually(async () => expect(await where(xero)).toBe('go.xero.com/'));
  });
});

describe('a page that goes away by itself', () => {
  const chosenTab = async (): Promise<string | null> =>
    (await hub.chrome()).locator('.tab[aria-selected="true"]').getAttribute('data-id');

  test('a page that closes itself does not leave its tab empty: the tab opens on its site again', async () => {
    await start();
    const website = await hub.openTab('website');
    await website.evaluate(() => {
      location.href = '/thanks';
    });
    await eventually(async () => expect(await where(website)).toBe('slingin.com.au/thanks'));
    // "You can close this window now", as a sign-out or a thank-you page does.
    await website.evaluate(() => window.close()).catch(() => undefined);

    const again = await hub.page((url) => url === 'https://slingin.com.au/');
    await eventually(async () => expect(await where(again)).toBe('slingin.com.au/'));
    expect(await chosenTab()).toBe('website');
    // The buttons work on it as on any page.
    const chrome = await hub.chrome();
    await again.evaluate(() => {
      location.href = '/products';
    });
    await eventually(async () => expect(await where(again)).toBe('slingin.com.au/products'));
    await chrome.locator('#home').click();
    await eventually(async () => expect(await where(again)).toBe('slingin.com.au/'));
  });

  test('a site out of sight cannot send anything to the normal browser or open a window: nobody asked it to', async () => {
    await start();
    await hub.openTab('website');
    await hub.openTab('dashboard');
    await hub.runInPage('https://go.xero.com/', 'location.href = "https://elsewhere.example/from-out-of-sight"');
    await hub.runInPage('https://go.xero.com/', 'window.open("https://elsewhere.example/advert"); window.open("https://go.xero.com/report"); undefined');
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await hub.opened()).toEqual([]);
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 });
    // It stays where it was.
    expect(await hub.textOf('https://go.xero.com/')).toContain('go.xero.com/');
  });

  test('a site whose first page sends its tab elsewhere waits, blank, until its tab is chosen; then it is tried again on show', async () => {
    await start({ sites: { leadingOff: ['https://dashboard.stripe.com'] } });
    await hub.dashboard();
    await eventually(async () => expect(await hub.siteRequests()).toContain('https://dashboard.stripe.com/'));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await hub.opened()).toEqual([]);

    const chrome = await hub.chrome();
    await chrome.locator('.tab[data-id="stripe"]').click();
    await eventually(async () => expect(await hub.opened()).toEqual(['https://elsewhere.example/']));
    expect((await hub.siteRequests()).filter((url) => url === 'https://dashboard.stripe.com/').length).toBe(2);
    // The empty page it waited on is not somewhere Back can go.
    expect(await chrome.locator('#back').isDisabled()).toBe(true);

    // Once the site lets the tab in, choosing it again brings the site, with nothing to go Back to.
    await hub.setLeadingOff([]);
    await hub.openTab('dashboard');
    const stripe = await hub.openTab('stripe');
    await eventually(async () => expect(await where(stripe)).toBe('dashboard.stripe.com/'));
    await eventually(async () => expect(await chrome.locator('#reload').isDisabled()).toBe(false));
    expect(await chrome.locator('#back').isDisabled()).toBe(true);
  });

  test('a page out of sight that closes itself is opened again out of sight, and the tab on show is left alone', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await xero.locator('#notes').click();
    await xero.keyboard.type('a reply in progress');
    const before = (await hub.siteRequests()).filter((url) => url === 'https://slingin.com.au/').length;
    await hub.runInPage('https://slingin.com.au/', 'window.close()');

    // The Website tab's site is opened again straight away, not only when its tab is next chosen.
    await eventually(async () =>
      expect((await hub.siteRequests()).filter((url) => url === 'https://slingin.com.au/').length).toBeGreaterThan(before),
    );
    await eventually(async () => expect(await hub.textOf('https://slingin.com.au/')).toContain('slingin.com.au/'));
    expect(await chosenTab()).toBe('xero');
    expect(await xero.locator('#notes').inputValue()).toBe('a reply in progress');
  });

  test('a page that keeps closing itself is not opened again for ever', async () => {
    await start();
    await hub.openTab('website');
    // Close whatever page the Website tab shows, as fast as the hub puts a new one there.
    let closed = 0;
    for (let round = 0; round < 40 && closed < 12; round += 1) {
      const page = await hub.page((url) => url === 'https://slingin.com.au/').catch(() => null);
      if (!page) break;
      await page.evaluate(() => window.close()).catch(() => undefined);
      closed += 1;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    // The hub gave up putting it back, and is none the worse: the tab opens again when chosen.
    expect(closed).toBeLessThan(12);
    await hub.openTab('dashboard');
    const website = await hub.openTab('website');
    expect(await where(website)).toBe('slingin.com.au/');
  });

  test('quitting does not wait for, or ask about, a page that has stopped working', async () => {
    await start();
    await hub.openTab('website');
    await hub.crashPage('https://slingin.com.au/');
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(await hub.quit(3000)).toBe(true);
    expect(await hub.askedInAll()).toEqual([]);
  });

  test('a tab whose page has stopped working says so, and Reload brings the page back', async () => {
    await start();
    await hub.openTab('website');
    await hub.crashPage('https://slingin.com.au/');

    await eventually(async () => expect(await hub.textOf('data:text/html')).toContain('Website stopped working'));
    expect(await chosenTab()).toBe('website');
    const chrome = await hub.chrome();
    await chrome.locator('#reload').click();
    // The tab shows its site again, in place of the page that said it had stopped.
    await eventually(async () => expect(await hub.onShow()).toEqual({ url: 'https://slingin.com.au/', text: expect.stringContaining('slingin.com.au/') as unknown as string }));
  });

  test('a page that stops working in a tab out of sight is put right too, and the tab on show is left alone', async () => {
    await start();
    await hub.openTab('website');
    const xero = await hub.openTab('xero');
    await xero.locator('#notes').click();
    await xero.keyboard.type('a reply in progress');
    await hub.crashPage('https://slingin.com.au/');

    await eventually(async () => expect(await hub.textOf('data:text/html')).toContain('Website stopped working'));
    expect(await chosenTab()).toBe('xero');
    expect(await xero.locator('#notes').inputValue()).toBe('a reply in progress');
  });
});

describe('the Mail tab', () => {
  test('choosing it brings MailCraft forward, each time it is chosen', async () => {
    await start({ mails: [] });
    const mail = await hub.openTab('mail');
    await eventually(async () => expect(await mail.locator('#status').textContent()).toBe('MailCraft is open in its own window.'));
    const first = hub.fake.callsTo('ui.focus').length;
    expect(first).toBeGreaterThan(0);

    await hub.openTab('dashboard');
    await hub.openTab('mail');
    await eventually(() => expect(hub.fake.callsTo('ui.focus').length).toBeGreaterThan(first));
    expect(await mail.locator('#help').isHidden()).toBe(true);
  });

  test('MailCraft is started once, however often it is asked for while it is still coming up', async () => {
    // A stand-in for MailCraft's program: it notes each time it is started, then stays up a while
    // without ever answering, as the real one does for its first seconds.
    const folder = await mkdtemp(path.join(tmpdir(), 'hub-stand-in-'));
    try {
      const starts = path.join(folder, 'starts.log');
      const program = path.join(folder, 'stand-in-mailcraft.sh');
      await writeFile(
        program,
        `#!/bin/sh\necho "started assistant-only=$MAILCRAFT_CONTROL_AGENTS_ONLY with $*" >> '${starts}'\nsleep 12\n`,
        { mode: 0o755 },
      );
      const count = async (): Promise<number> => (await readFile(starts, 'utf8').catch(() => '')).split('\n').filter(Boolean).length;
      await start({ mailcraft: 'closed', env: { SLINGIN_HUB_MAILCRAFT: program, SLINGIN_HUB_START_MAILCRAFT: '1' } });
      // The hub starts it by itself on finding it closed: on the port it watches, and set so that
      // nothing is sent, deleted or saved through that port without the owner being asked.
      await eventually(async () => expect(await count()).toBe(1));
      expect((await readFile(starts, 'utf8')).trim()).toBe(`started assistant-only=1 with --control ${hub.fake.port}`);

      const dashboard = await hub.dashboard();
      await eventually(async () => expect((await hub.watchLine()).openButtonShown).toBe(true));
      await dashboard.locator('#watch-open').click();
      await dashboard.locator('#watch-open').click();
      const mail = await hub.openTab('mail');
      await eventually(async () => expect(await mail.locator('#status').textContent()).toContain('starting'));
      await hub.openTab('dashboard');
      await hub.openTab('mail');
      await new Promise((resolve) => setTimeout(resolve, 1000));

      expect(await count()).toBe(1);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe('closing and quitting', () => {
  test('quitting with nothing unsaved closes the hub without a question', async () => {
    await start();
    await hub.openTab('xero');
    await hub.openTab('admin');
    expect(await hub.quit()).toBe(true);
  });

  test('quitting asks about a tab with unsaved changes; Stay keeps everything as it was', async () => {
    await start();
    await hub.openTab('xero');
    const admin = await hub.openTab('admin');
    await leaveUnsaved(admin);
    await hub.answer(STAY);

    expect(await hub.quit(3000)).toBe(false);
    expect(await hub.asked()).toEqual(['Leave Admin?']);
    // It also notes the question where a hub nobody is watching can be read afterwards.
    await eventually(() => expect(hub.said()).toContain('asked: Leave Admin?'));
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 });
    // The tab asked about still holds what was typed, and the other tab was not closed behind it.
    expect(await admin.locator('#notes').inputValue()).toBe('half-typed');
    expect(admin.isClosed()).toBe(false);
    const chrome = await hub.chrome();
    expect(await chrome.locator('.tab[aria-selected="true"]').getAttribute('data-id')).toBe('admin');

    await hub.answer(LEAVE);
    expect(await hub.quit()).toBe(true);
  });

  test('Stay keeps every tab and pop-up exactly as it was, even when the unsaved changes are in a tab out of sight', async () => {
    await start();
    const dashboard = await hub.dashboard();
    const admin = await hub.openTab('admin');
    await leaveUnsaved(admin);
    // The tab on show holds something half-written that its page does not guard, and has a pop-up open.
    const xero = await hub.openTab('xero');
    await xero.locator('#notes').click();
    await xero.keyboard.type('a reply in progress');
    await xero.evaluate(() => {
      window.open('https://go.xero.com/report', '_blank');
    });
    await eventually(async () => expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 1 }));
    const popup = await hub.page((url) => url === 'https://go.xero.com/report');
    await hub.answer(STAY);

    expect(await hub.quit(3000)).toBe(false);
    expect(await hub.asked()).toEqual(['Leave Admin?']);
    // Nothing was closed to find that out.
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 1 });
    expect([dashboard.isClosed(), admin.isClosed(), xero.isClosed(), popup.isClosed()]).toEqual([false, false, false, false]);
    expect(await xero.evaluate(() => (document.getElementById('notes') as HTMLTextAreaElement).value)).toBe('a reply in progress');
    expect(await admin.evaluate(() => (document.getElementById('notes') as HTMLTextAreaElement).value)).toBe('half-typed');
    const chrome = await hub.chrome();
    expect(await chrome.locator('.tab[aria-selected="true"]').getAttribute('data-id')).toBe('xero');
    // The Mail page was never made afresh, so MailCraft was not brought forward over the owner's work.
    expect(hub.fake.callsTo('ui.focus')).toEqual([]);
  });

  test('the owner is asked once about each page with unsaved changes, and not again while it closes', async () => {
    await start();
    const admin = await hub.openTab('admin');
    await leaveUnsaved(admin);
    const xero = await hub.openTab('xero');
    await leaveUnsaved(xero);
    await hub.answer(LEAVE);

    expect(await hub.quit()).toBe(true);
    // The tab on show is asked about first, then the other.
    expect(await hub.askedInAll()).toEqual(['Leave Xero?', 'Leave Admin?']);
  });

  test.each([
    [
      'by handing back a message, as older pages do',
      () => {
        window.onbeforeunload = () => 'There are unsaved changes.';
      },
    ],
    [
      'by only setting the warning text, without calling the close off',
      () => {
        window.addEventListener('beforeunload', (event) => {
          event.returnValue = 'There are unsaved changes.';
        });
      },
    ],
  ])('a page that guards its work %s is asked about just the same', async (_how, guard) => {
    await start();
    const admin = await hub.openTab('admin');
    await admin.evaluate(guard);
    await admin.locator('#notes').click();
    await admin.keyboard.type('half-typed');
    // Out of sight, so only the hub's own question to the page can find the unsaved work
    // before anything else has been closed.
    const xero = await hub.openTab('xero');
    await xero.locator('#notes').click();
    await xero.keyboard.type('a reply in progress');
    await hub.answer(STAY);

    expect(await hub.quit(3000)).toBe(false);
    expect(await hub.asked()).toEqual(['Leave Admin?']);
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 });
    // The tab that guards nothing was not closed on the way to finding the one that does.
    expect([admin.isClosed(), xero.isClosed()]).toEqual([false, false]);
    expect(await xero.evaluate(() => (document.getElementById('notes') as HTMLTextAreaElement).value)).toBe('a reply in progress');
    expect(await admin.evaluate(() => (document.getElementById('notes') as HTMLTextAreaElement).value)).toBe('half-typed');

    await hub.answer(LEAVE);
    expect(await hub.quit()).toBe(true);
  });

  test('a page that is busy for a moment when the hub quits is still asked about, not closed', async () => {
    await start();
    const website = await hub.openTab('website');
    await leaveUnsaved(website);
    // For three seconds the page can answer nothing.
    await keepBusy(website, 3000);
    await hub.answer(STAY);

    expect(await hub.quit(5000)).toBe(false);
    expect(await hub.asked()).toEqual(['Leave Website?']);
    expect(website.isClosed()).toBe(false);
    expect(await website.locator('#notes').inputValue()).toBe('half-typed');
  });

  test.skipIf(process.platform === 'darwin')('the close button asks too, and Stay keeps the window open', async () => {
    await start();
    const admin = await hub.openTab('admin');
    await leaveUnsaved(admin);
    await hub.answer(STAY);
    await hub.pressClose();
    await eventually(async () => expect(await hub.asked()).toEqual(['Leave Admin?']));
    expect(hub.hasQuit).toBe(false);
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 });

    await hub.answer(LEAVE);
    await hub.pressClose();
    expect(await hub.waitForExit(6000)).toBe(true);
  });

  test.runIf(process.platform === 'darwin')('on a Mac the close button hides the window and the hub keeps running', async () => {
    await start({ mails: mailbox() });
    await hub.dashboard();
    await hub.pressClose();
    await eventually(async () =>
      expect(await hub.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().map((window) => window.isVisible()))).toEqual([false]),
    );
    expect(hub.hasQuit).toBe(false);
    expect(await hub.asked()).toEqual([]);
  });

  test('a pop-up window with unsaved changes is asked about before the hub quits', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await xero.evaluate(() => {
      window.open('https://go.xero.com/new-invoice', '_blank');
    });
    const popup = await hub.page((url) => url === 'https://go.xero.com/new-invoice');
    popup.on('dialog', () => undefined);
    await leaveUnsaved(popup);
    await hub.answer(STAY);

    expect(await hub.quit(3000)).toBe(false);
    expect(await hub.asked()).toEqual(['Leave this page?']);
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 1 });
    expect(await popup.locator('#notes').inputValue()).toBe('half-typed');
  });

  test('a page that is stuck is asked about, not closed behind the owner’s back; it cannot keep the hub open either', async () => {
    await start();
    const website = await hub.openTab('website');
    await website.locator('#notes').click();
    await website.keyboard.type('x');
    // Stuck in its own code: it neither agrees nor objects.
    await keepBusy(website, 120_000);
    await hub.answer(STAY);
    expect(await hub.quit(1000)).toBe(false);
    // The hub waits five seconds for the page's answer before it asks the owner instead.
    await eventually(async () => expect(await hub.asked()).toEqual(['Website is not answering.']), 12_000);
    expect(hub.hasQuit).toBe(false);
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 0 });

    await hub.answer(LEAVE);
    expect(await hub.quit(15_000)).toBe(true);
  });

  test('a page that never finishes closing cannot keep the hub from quitting', async () => {
    await start();
    await hub.dashboard();
    await eventually(async () => expect(await hub.textOf('https://go.xero.com/')).toContain('go.xero.com/'));
    // The Xero page is told to close but never goes, as a page whose program is stuck would not.
    await hub.app.evaluate(({ webContents }) => {
      const xero = webContents.getAllWebContents().find((contents) => contents.getURL() === 'https://go.xero.com/');
      if (!xero) throw new Error('no Xero page');
      xero.close = () => undefined;
    });

    const gone = await hub.quit(25_000);
    expect(await hub.askedInAll()).toEqual([]);
    expect(gone).toBe(true);
  });

  test('with every site open and slow to close, quitting is still quick: pages nobody used are not waited for', async () => {
    // Every site takes a minute over being told it is about to close, as pages still busy loading on a slow Mac can.
    await start({ sites: { slowToAnswer: ['https://'] } });
    await hub.dashboard();
    const sites = TABS.filter((tab) => tab.kind === 'site').length;
    await eventually(async () => expect((await hub.siteRequests()).length).toBeGreaterThanOrEqual(sites));

    const started = Date.now();
    const gone = await hub.quit(10_000);
    expect(await hub.askedInAll()).toEqual([]);
    expect(gone, `still running after ${Date.now() - started} ms`).toBe(true);
  });

  test('a page that is stuck but was never typed or clicked in is closed without a question', async () => {
    await start();
    const website = await hub.openTab('website');
    // Seen on a real Mac: a sign-in page nobody had touched was slow to answer, and the hub would not quit.
    await keepBusy(website, 120_000);

    const gone = await hub.quit(12_000);
    expect(await hub.askedInAll()).toEqual([]);
    expect(gone).toBe(true);
  });

  test('a page that would object, but was never typed or clicked in, is closed as a browser would close it', async () => {
    await start();
    await hub.openTab('xero');
    await hub.runInPage('https://go.xero.com/', OBJECTS_TO_CLOSING);

    const gone = await hub.quit(12_000);
    expect(await hub.askedInAll()).toEqual([]);
    expect(gone).toBe(true);
  });

  test('what was typed into a page goes when the page is loaded afresh, and it is then not asked', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await xero.locator('#notes').click();
    await xero.keyboard.type('half-typed');
    await hub.chooseFromViewMenu('Reload This Tab');
    await eventually(async () => expect(await xero.locator('#notes').inputValue()).toBe(''));
    await hub.runInPage('https://go.xero.com/', OBJECTS_TO_CLOSING);

    const gone = await hub.quit(12_000);
    expect(await hub.askedInAll()).toEqual([]);
    expect(gone).toBe(true);
  });

  /**
   * Puts a frame from another site into a tab's page without that counting as the owner using the
   * page, and gives back the frame once it has loaded. Such a frame has its own process, and the
   * clicks and keys that go into it are not reported to the hub as the page's.
   */
  async function frameFromElsewhere(page: Page, address: string, src: string): Promise<Frame> {
    await hub.runInPage(address, `document.body.insertAdjacentHTML('beforeend', '<iframe id="form" src="${src}" width="400" height="200"></iframe>')`);
    const inner = await eventually(() => {
      const found = page.frames().find((frame) => frame.url() === src);
      if (!found) throw new Error('the frame from the other site has not loaded');
      return found;
    });
    // Not by running script in it: the test driver's script counts, to the browser, as the owner using the frame.
    await inner.waitForLoadState('load');
    return inner;
  }

  test('work typed only into a frame from another site is asked about before quitting; Stay keeps it', async () => {
    await start();
    await hub.setObjecting(['https://forms.example/']);
    const website = await hub.openTab('website');
    const form = await frameFromElsewhere(website, 'https://slingin.com.au/', 'https://forms.example/enquiry');
    await form.locator('#notes').click();
    await website.keyboard.type('half-typed');
    await hub.answer(STAY);

    expect(await hub.quit(8000)).toBe(false);
    expect(await hub.asked()).toEqual(['Leave Website?']);
    expect(await form.locator('#notes').inputValue()).toBe('half-typed');

    await hub.answer(LEAVE);
    expect(await hub.quit()).toBe(true);
  });

  test('so is reloading the tab', async () => {
    await start();
    await hub.setObjecting(['https://forms.example/']);
    const website = await hub.openTab('website');
    const form = await frameFromElsewhere(website, 'https://slingin.com.au/', 'https://forms.example/enquiry');
    await form.locator('#notes').click();
    await website.keyboard.type('half-typed');
    await hub.answer(STAY);

    await hub.chooseFromViewMenu('Reload This Tab');
    await eventually(async () => expect(await hub.asked()).toEqual(['Leave Website?']));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await form.locator('#notes').inputValue()).toBe('half-typed');
  });

  test('a page holding a frame from another site, both of which would object but neither used, does not hold up quitting', async () => {
    await start();
    await hub.setObjecting(['https://forms.example/']);
    const website = await hub.openTab('website');
    await frameFromElsewhere(website, 'https://slingin.com.au/', 'https://forms.example/enquiry');
    await hub.runInPage('https://slingin.com.au/', OBJECTS_TO_CLOSING);

    const gone = await hub.quit(12_000);
    expect(await hub.askedInAll()).toEqual([]);
    expect(gone).toBe(true);
  });

  test('the keys of a shortcut do not count as typing in the page on show', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await hub.runInPage('https://go.xero.com/', OBJECTS_TO_CLOSING);
    // A lone modifier, and a shortcut that chooses a tab, both reach the page before the menu acts.
    await xero.keyboard.press('Control');
    await xero.keyboard.press('Meta');
    await xero.keyboard.press('Shift');
    await xero.keyboard.press('Control+4');
    await hub.openTab('dashboard');

    const gone = await hub.quit(12_000);
    expect(await hub.askedInAll()).toEqual([]);
    expect(gone).toBe(true);
  });

  test('a frame inside a page that never answers does not hold up quitting, or have the owner asked about a page that is fine', async () => {
    await start();
    const website = await hub.openTab('website');
    // Typed in, so the page is one the hub asks before closing it.
    await website.locator('#notes').click();
    await website.keyboard.type('x');
    // Something another site put in the page (a sign-in button, a robot check) that is busy with its own sums.
    await website.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const frame = document.createElement('iframe');
          frame.src = 'https://checks.example/robot';
          frame.addEventListener('load', () => resolve(), { once: true });
          document.body.append(frame);
        }),
    );
    const inner = website.frames().find((frame) => frame.url() === 'https://checks.example/robot');
    if (!inner) throw new Error('the frame from the other site did not load');
    void inner
      .evaluate(() => {
        const until = Date.now() + 120_000;
        while (Date.now() < until) {
          // Busy.
        }
      })
      .catch(() => undefined);
    // The page around it still answers.
    await eventually(async () => expect(await website.evaluate(() => document.readyState)).toBe('complete'));
    await new Promise((resolve) => setTimeout(resolve, 500));

    const gone = await hub.quit(12_000);
    expect(await hub.askedInAll()).toEqual([]);
    expect(gone).toBe(true);
  });

  test.skipIf(process.platform === 'darwin')('the close button asks about a pop-up window with unsaved changes too', async () => {
    await start();
    const xero = await hub.openTab('xero');
    await xero.evaluate(() => {
      window.open('https://go.xero.com/new-invoice', '_blank');
    });
    const popup = await hub.page((url) => url === 'https://go.xero.com/new-invoice');
    popup.on('dialog', () => undefined);
    await leaveUnsaved(popup);
    await hub.answer(STAY);

    await hub.pressClose();
    await eventually(async () => expect(await hub.asked()).toEqual(['Leave this page?']));
    expect(hub.hasQuit).toBe(false);
    expect(await hub.windowCounts()).toEqual({ hub: 1, popups: 1 });
    expect(await popup.locator('#notes').inputValue()).toBe('half-typed');
  });
});
