import { describe, expect, test } from 'vitest';
import { TABS, layout, tabById } from '../src/main/tabs';
import { decideNavigation } from '../src/main/navigation';

describe('TABS', () => {
  test('lists the seven tabs in the order they are shown', () => {
    expect(TABS.map((t) => t.id)).toEqual(['dashboard', 'website', 'admin', 'xero', 'stripe', 'mail', 'claude']);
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
