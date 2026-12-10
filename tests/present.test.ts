import { describe, expect, test } from 'vitest';
import type { HubItem } from '../src/main/notify/classify';
import { badgesFor, noticesFor } from '../src/main/notify/present';
import type { WatchSnapshot } from '../src/main/notify/watcher';
import { badgeText } from '../src/shared';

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
  test('stops counting at 99', () => {
    expect(badgeText(100)).toBe('99+');
  });
  test('shows nothing for a number that makes no sense', () => {
    expect(badgeText(-1)).toBe('');
    expect(badgeText(Number.NaN)).toBe('');
  });
});

describe('badgesFor', () => {
  test('puts waiting website items on the Dashboard tab and unread mail on the Mail tab', () => {
    expect(badgesFor(snapshot([order, quote], 9))).toEqual({ dashboard: 2, mail: 9 });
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
  test('passes on why it is not watching', () => {
    const off: WatchSnapshot = { status: { state: 'off', reason: 'not-running' }, items: [], unreadMail: 0 };
    expect(noticesFor(off).watch).toEqual({ state: 'off', reason: 'not-running' });
  });
});
