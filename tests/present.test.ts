import { describe, expect, test } from 'vitest';
import type { HubItem } from '../src/main/notify/classify';
import { badgesFor, noticesFor } from '../src/main/notify/present';
import type { WatchSnapshot } from '../src/main/notify/watcher';
import { badgeText, isNavAction, shortcutDigit } from '../src/shared';

const quote: HubItem = {
  key: 'mail:41',
  kind: 'quote',
  mailId: 41,
  customer: 'Jane Example',
  itemCount: 2,
  receivedAt: '2026-12-01T10:03:48Z',
};
const order: HubItem = {
  key: 'mail:42',
  kind: 'order',
  mailId: 42,
  orderNumber: 'SL-1000',
  total: '$110.00',
  customer: 'John Sample',
  receivedAt: '2026-12-01T11:00:00Z',
};
const snapshot = (items: HubItem[], unreadMail: number): WatchSnapshot => ({
  status: { state: 'watching' },
  items,
  unreadMail,
});

describe('badgeText', () => {
  test('shows nothing for zero', () => {
    expect(badgeText(0)).toBe('');
  });
  test('shows the number', () => {
    expect(badgeText(7)).toBe('7');
  });
  test('shows one', () => {
    expect(badgeText(1)).toBe('1');
  });
  test('shows 99 as it is', () => {
    expect(badgeText(99)).toBe('99');
  });
  test('stops counting at 99', () => {
    expect(badgeText(100)).toBe('99+');
  });
  test('shows nothing for a number that makes no sense', () => {
    expect(badgeText(-1)).toBe('');
    expect(badgeText(Number.NaN)).toBe('');
  });
});

describe('isNavAction', () => {
  test.each(['back', 'forward', 'reload', 'home', 'external'])('knows the "%s" button', (action) => {
    expect(isNavAction(action)).toBe(true);
  });
  test.each(['', 'sideways', 'Back', 'external ', 'constructor', 'toString', 7, null, undefined, ['back'], { action: 'back' }])(
    'does not take %j for one of the buttons',
    (action) => {
      expect(isNavAction(action)).toBe(false);
    },
  );
});

describe('shortcutDigit', () => {
  test('the first tab is chosen with 1', () => {
    expect(shortcutDigit(0)).toBe('1');
  });
  test('the ninth tab is chosen with 9', () => {
    expect(shortcutDigit(8)).toBe('9');
  });
  test('a tenth tab has no shortcut, because 0 already means Actual Size', () => {
    expect(shortcutDigit(9)).toBeUndefined();
    expect(shortcutDigit(10)).toBeUndefined();
  });
  test.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('%s is not a place in the list, so it has none', (place) => {
    expect(shortcutDigit(place)).toBeUndefined();
  });
});

const payment: HubItem = {
  key: 'mail:43',
  kind: 'payment',
  mailId: 43,
  amount: 'A$110.00',
  customer: 'John Sample',
  receivedAt: '2026-12-01T12:00:00Z',
};
const xeroAlert: HubItem = { key: 'mail:44', kind: 'xero-alert', mailId: 44, receivedAt: '2026-12-01T13:00:00Z' };

describe('badgesFor', () => {
  test('puts each kind of item on the tab it belongs to, everything on the Dashboard, and unread mail on Mail', () => {
    expect(badgesFor(snapshot([xeroAlert, payment, order, quote], 9))).toEqual({
      dashboard: 4,
      admin: 2,
      stripe: 1,
      xero: 1,
      mail: 9,
    });
  });
  test('shows nothing on a tab with nothing waiting', () => {
    expect(badgesFor(snapshot([], 0))).toEqual({ dashboard: 0, admin: 0, stripe: 0, xero: 0, mail: 0 });
  });
});

describe('noticesFor', () => {
  test('gives the dashboard a line for each waiting item', () => {
    expect(noticesFor(snapshot([order, quote], 9))).toEqual({
      watch: { state: 'watching' },
      unreadMail: 9,
      items: [
        { key: 'mail:42', kind: 'order', title: 'Order SL-1000', detail: '$110.00 · John Sample', receivedAt: '2026-12-01T11:00:00Z' },
        { key: 'mail:41', kind: 'quote', title: 'Quote request', detail: 'Jane Example · 2 items', receivedAt: '2026-12-01T10:03:48Z' },
      ],
    });
  });
  test('names payments and Xero alerts', () => {
    expect(noticesFor(snapshot([xeroAlert, payment], 0)).items.map((item) => [item.kind, item.title, item.detail])).toEqual([
      ['xero-alert', 'Xero could not deliver an email', 'Open it to see which address failed'],
      ['payment', 'Payment received', 'A$110.00 · John Sample'],
    ]);
  });
  test('warns when an item’s sender could not be verified', () => {
    const [item] = noticesFor(snapshot([{ ...payment, unverified: true }], 0)).items;
    expect(item?.caution).toBe('MailCraft could not confirm who sent this email. Check it before acting on it.');
  });
  test('marks a practice item as such', () => {
    const [item] = noticesFor(snapshot([{ ...quote, test: true }], 0)).items;
    expect(item?.test).toBe(true);
  });
  test('passes on why it is not watching', () => {
    const off: WatchSnapshot = { status: { state: 'off', reason: 'not-running' }, items: [], unreadMail: 0 };
    expect(noticesFor(off).watch).toEqual({ state: 'off', reason: 'not-running' });
  });
});
