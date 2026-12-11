import { describe, expect, test } from 'vitest';
import { TABS, layout, signInStores, tabById, type SiteTab, type Tab } from '../src/main/tabs';
import { decideNavigation, decidePopup, signInInstead } from '../src/main/navigation';

describe('TABS', () => {
  test('lists the ten tabs in the order they are shown', () => {
    expect(TABS.map((t) => t.id)).toEqual([
      'dashboard',
      'website',
      'admin',
      'xero',
      'stripe',
      'mail',
      'claude',
      'gmail',
      'calendar',
      'drive',
    ]);
  });
  test('no two tabs share an id or a name', () => {
    expect(new Set(TABS.map((tab) => tab.id)).size).toBe(TABS.length);
    expect(new Set(TABS.map((tab) => tab.label)).size).toBe(TABS.length);
  });
  test('Claude is the real site, with a sign-in of its own', () => {
    const claude = tabById('claude');
    expect(claude).toMatchObject({ kind: 'site', url: 'https://claude.ai/', partition: 'persist:claude' });
    const others = TABS.filter((tab) => tab.kind === 'site' && tab.id !== 'claude').map((tab) => (tab.kind === 'site' ? tab.partition : ''));
    expect(others).not.toContain('persist:claude');
  });
  test('every site tab starts on a page it is allowed to stay on', () => {
    for (const tab of TABS) {
      if (tab.kind === 'site') expect([tab.id, decideNavigation(tab, tab.url)]).toEqual([tab.id, 'stay']);
    }
  });
  test('the website and its admin share one sign-in', () => {
    const website = tabById('website');
    const admin = tabById('admin');
    expect(website?.kind === 'site' && admin?.kind === 'site' && website.partition === admin.partition).toBe(true);
  });
  test('Xero and Stripe keep separate sign-ins', () => {
    const xero = tabById('xero');
    const stripe = tabById('stripe');
    expect(xero?.kind === 'site' && stripe?.kind === 'site' && xero.partition !== stripe.partition).toBe(true);
  });
  test('sign-ins are kept between runs', () => {
    for (const tab of TABS) {
      if (tab.kind === 'site') expect(tab.partition.startsWith('persist:')).toBe(true);
    }
  });
  test('an unknown tab id finds nothing', () => {
    expect(tabById('nope')).toBeUndefined();
  });
  test('tabs that share a sign-in say the same thing about what browser they are', () => {
    const said = new Map<string, Set<string>>();
    for (const tab of TABS) {
      if (tab.kind !== 'site') continue;
      said.set(tab.partition, (said.get(tab.partition) ?? new Set()).add(tab.identity ?? 'plain'));
    }
    for (const [partition, identities] of said) expect([partition, identities.size]).toEqual([partition, 1]);
  });
});

describe('the Google tabs', () => {
  const google = (id: string): SiteTab => {
    const tab = tabById(id);
    if (tab?.kind !== 'site') throw new Error(`${id} is not a site tab`);
    return tab;
  };
  const gmail = google('gmail');
  const calendar = google('calendar');
  const drive = google('drive');

  test('open on Gmail, Calendar and Drive for the first account signed in', () => {
    expect([gmail.label, gmail.url]).toEqual(['Gmail', 'https://mail.google.com/mail/u/0/']);
    expect([calendar.label, calendar.url]).toEqual(['Calendar', 'https://calendar.google.com/calendar/u/0/r']);
    expect([drive.label, drive.url]).toEqual(['Drive', 'https://drive.google.com/drive/u/0/my-drive']);
  });

  test('share one Google sign-in, which no other tab has', () => {
    expect(new Set([gmail.partition, calendar.partition, drive.partition])).toEqual(new Set(['persist:google']));
    const others = TABS.flatMap((tab) => (tab.kind === 'site' && !['gmail', 'calendar', 'drive'].includes(tab.id) ? [tab.partition] : []));
    expect(others).not.toContain('persist:google');
  });

  test('may all go to the same places, so that one can lead to another', () => {
    expect(calendar.hosts).toEqual(gmail.hosts);
    expect(drive.hosts).toEqual(gmail.hosts);
  });

  test('tell Google what they are, while every other site is shown plain Chrome', () => {
    for (const tab of TABS) {
      if (tab.kind !== 'site') continue;
      const isGoogle = tab.partition === 'persist:google';
      expect([tab.id, tab.identity ?? 'plain']).toEqual([tab.id, isGoogle ? 'own' : 'plain']);
    }
  });

  test.each([
    'https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fmail.google.com%2Fmail%2Fu%2F0%2F&service=mail',
    'https://accounts.google.com/v3/signin/challenge/pwd',
    'https://accounts.google.com/CheckCookie?continue=https%3A%2F%2Fmail.google.com%2Fmail%2Fu%2F0%2F',
    'https://accounts.youtube.com/accounts/SetSID?ssdc=1&sidt=MADE-UP',
    'https://accounts.google.com.au/accounts/SetSID?ssdc=1&sidt=MADE-UP',
    'https://mail.google.com/accounts/SetOSID?authuser=0',
    'https://myaccount.google.com/interstitials/birthday',
    'https://gds.google.com/web/chip?continue=https%3A%2F%2Fmail.google.com%2Fmail%2Fu%2F0%2F',
    'https://mail.google.com/mail/u/0/#inbox',
  ])('every step of signing in stays in the tab: %s', (step) => {
    expect(decideNavigation(gmail, step)).toBe('stay');
  });

  test('name Google\u2019s own places one by one, never all of google.com', () => {
    expect(gmail.hosts).not.toContain('google.com');
    for (const host of gmail.hosts) expect(host.split('.').length).toBeGreaterThan(2);
  });

  test.each([
    ['a site anyone can build on Google Sites', 'https://sites.google.com/view/made-up-sign-in'],
    ['a program anyone can publish with Apps Script', 'https://script.google.com/macros/s/MADE-UP/exec'],
    ['a search', 'https://www.google.com/search?q=lifting+slings'],
    ['a link in an email, which Google passes through its own address first', 'https://www.google.com/url?q=https://elsewhere.example/&source=gmail'],
    ['a video call, which needs the camera the hub refuses', 'https://meet.google.com/abc-defg-hij'],
    ['YouTube itself', 'https://www.youtube.com/watch?v=MADE-UP'],
    ['Google Australia', 'https://www.google.com.au/'],
    ['a file viewer on the host where strangers\u2019 files live', 'https://doc-0k-8s-apps-viewer.googleusercontent.com/viewer/secure/pdf/MADE-UP'],
    ['an attachment on that host', 'https://mail-attachment.googleusercontent.com/attachment/u/0/?ui=2'],
  ])('%s opens in the normal browser, not in the hub', (_what, address) => {
    expect(decideNavigation(gmail, address)).toBe('external');
    expect(decidePopup(gmail, address)).toBe('external');
  });

  test('a document opened from Drive, and a file fetched from its preview, get a hub window', () => {
    expect(decidePopup(drive, 'https://docs.google.com/document/d/MADE-UP/edit')).toBe('window');
    expect(decidePopup(drive, 'https://docs.google.com/spreadsheets/d/MADE-UP/edit')).toBe('window');
    expect(decidePopup(drive, 'https://drive.usercontent.google.com/uc?id=MADE-UP&export=download')).toBe('window');
  });

  test('each has a sign-in page of its own to fall back on, which leads back to the tab', () => {
    const services: Record<string, string> = { gmail: 'mail', calendar: 'cl', drive: 'wise' };
    for (const tab of [gmail, calendar, drive]) {
      const signIn = new URL(tab.signedOut?.signIn ?? 'about:blank');
      expect([tab.id, signIn.origin + signIn.pathname]).toEqual([tab.id, 'https://accounts.google.com/ServiceLogin']);
      expect([tab.id, signIn.searchParams.get('service')]).toEqual([tab.id, services[tab.id]]);
      expect([tab.id, signIn.searchParams.get('continue')]).toEqual([tab.id, tab.url]);
      expect([tab.id, decideNavigation(tab, signIn.href)]).toEqual([tab.id, 'stay']);
    }
  });

  test('are sent to that sign-in page when Google turns a signed-out visitor away to its sales pages', () => {
    expect(signInInstead(gmail, 'https://workspace.google.com/intl/en-US/gmail/')).toBe(gmail.signedOut?.signIn);
    expect(signInInstead(calendar, 'https://workspace.google.com/intl/en-US/products/calendar/')).toBe(calendar.signedOut?.signIn);
    expect(signInInstead(drive, 'https://workspace.google.com/intl/en-US/products/drive/')).toBe(drive.signedOut?.signIn);
  });

  test('no other tab has such a detour', () => {
    for (const tab of TABS) {
      if (tab.kind === 'site' && tab.partition !== 'persist:google') expect([tab.id, tab.signedOut]).toEqual([tab.id, undefined]);
    }
  });
});

describe('signInStores', () => {
  test('names each place a sign-in is kept once, with what its tabs say they are', () => {
    expect(signInStores()).toEqual([
      { partition: 'persist:slingin', identity: 'plain' },
      { partition: 'persist:xero', identity: 'plain' },
      { partition: 'persist:stripe', identity: 'plain' },
      { partition: 'persist:claude', identity: 'plain' },
      { partition: 'persist:google', identity: 'own' },
    ]);
  });
  test("leaves out the hub's own pages, which keep no sign-in", () => {
    const tabs: Tab[] = [
      { kind: 'local', id: 'dashboard', label: 'Dashboard', page: 'dashboard.html' },
      { kind: 'site', id: 'one', label: 'One', url: 'https://one.example/', hosts: ['one.example'], partition: 'persist:one', identity: 'own' },
      { kind: 'site', id: 'two', label: 'Two', url: 'https://one.example/two', hosts: ['one.example'], partition: 'persist:one', identity: 'own' },
    ];
    expect(signInStores(tabs)).toEqual([{ partition: 'persist:one', identity: 'own' }]);
  });
});

describe('layout', () => {
  test('puts the tab strip across the top and the page in the rest', () => {
    expect(layout({ width: 1200, height: 800 }, 48)).toEqual({
      chrome: { x: 0, y: 0, width: 1200, height: 48 },
      page: { x: 0, y: 48, width: 1200, height: 752 },
    });
  });
  test('never gives the page a negative height in a tiny window', () => {
    expect(layout({ width: 300, height: 20 }, 48).page.height).toBe(0);
  });
});
