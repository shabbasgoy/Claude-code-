import { describe, expect, test } from 'vitest';
import type { HubItem } from '../src/main/notify/classify';
import { ItemTracker, alertsFor, describeItem, labelItem } from '../src/main/notify/tracker';

const quote = (n: number, receivedAt = `2026-12-0${n}T09:00:00Z`): HubItem => ({
  key: `mail:${n}`,
  kind: 'quote',
  mailId: n,
  customer: `Customer ${n}`,
  itemCount: n,
  receivedAt,
});
const order = (n: number): HubItem => ({
  key: `mail:${n}`,
  kind: 'order',
  mailId: n,
  orderNumber: `SL-100${n}`,
  total: '$110.00',
  customer: `Customer ${n}`,
  receivedAt: `2026-12-0${n}T09:00:00Z`,
});

describe('ItemTracker', () => {
  test('counts what is waiting when it first looks, and says it is the first look', () => {
    const tracker = new ItemTracker();
    const change = tracker.update([quote(1), order(2)]);
    expect(change).toEqual({ initial: true, added: [quote(1), order(2)] });
    expect(tracker.count).toBe(2);
  });
  test('lists the newest item first', () => {
    const tracker = new ItemTracker();
    tracker.update([quote(1), quote(3), quote(2)]);
    expect(tracker.items.map((i) => i.key)).toEqual(['mail:3', 'mail:2', 'mail:1']);
  });
  test('reports only the items it has not seen before', () => {
    const tracker = new ItemTracker();
    tracker.update([quote(1)]);
    expect(tracker.update([quote(1), order(2)])).toEqual({ initial: false, added: [order(2)] });
  });
  test('counts down when an item has been read in the mail program', () => {
    const tracker = new ItemTracker();
    tracker.update([quote(1), order(2)]);
    tracker.update([order(2)]);
    expect(tracker.count).toBe(1);
  });
  test('counts down at once when an item is opened from the hub', () => {
    const tracker = new ItemTracker();
    tracker.update([quote(1), order(2)]);
    expect(tracker.open('mail:1')).toBe(true);
    expect(tracker.count).toBe(1);
  });
  test('keeps an opened item out even while the mail program still shows it unread', () => {
    const tracker = new ItemTracker();
    tracker.update([quote(1)]);
    tracker.open('mail:1');
    expect(tracker.update([quote(1)]).added).toEqual([]);
    expect(tracker.count).toBe(0);
  });
  test('brings an item back, without a new alert, when it is marked unread again later', () => {
    const tracker = new ItemTracker();
    tracker.update([quote(1)]);
    tracker.open('mail:1');
    tracker.update([]);
    expect(tracker.update([quote(1)]).added).toEqual([]);
    expect(tracker.count).toBe(1);
  });
  test('opening something that is not waiting changes nothing', () => {
    const tracker = new ItemTracker();
    tracker.update([quote(1)]);
    expect(tracker.open('mail:9')).toBe(false);
    expect(tracker.count).toBe(1);
  });
});

const payment = (n: number): HubItem => ({
  key: `mail:${n}`,
  kind: 'payment',
  mailId: n,
  amount: 'A$110.00',
  customer: `Customer ${n}`,
  receivedAt: `2026-12-0${n}T09:00:00Z`,
});
const xeroAlert = (n: number): HubItem => ({
  key: `mail:${n}`,
  kind: 'xero-alert',
  mailId: n,
  receivedAt: `2026-12-0${n}T09:00:00Z`,
});

describe('describeItem', () => {
  test('describes a payment', () => {
    expect(describeItem(payment(4))).toEqual({ title: 'Payment received', body: 'A$110.00 · Customer 4' });
  });
  test('describes an email the accounts service could not deliver', () => {
    expect(describeItem(xeroAlert(5))).toEqual({
      title: 'Xero could not deliver an email',
      body: 'Open it to see which address failed',
    });
  });
  test('says so when the sender could not be verified', () => {
    expect(describeItem({ ...order(3), unverified: true }).title).toBe('New order SL-1003 (sender not verified)');
  });
  test('describes a quote request', () => {
    expect(describeItem(quote(2))).toEqual({ title: 'New quote request', body: 'Customer 2 · 2 items' });
  });
  test('describes a quote request for one item', () => {
    expect(describeItem(quote(1)).body).toBe('Customer 1 · 1 item');
  });
  test('describes a paid order', () => {
    expect(describeItem(order(3))).toEqual({ title: 'New order SL-1003', body: '$110.00 · Customer 3' });
  });
});

describe('alertsFor', () => {
  test('says nothing when nothing is new', () => {
    expect(alertsFor({ initial: false, added: [] })).toEqual([]);
    expect(alertsFor({ initial: true, added: [] })).toEqual([]);
  });
  test('gives one alert per new item when a few arrive', () => {
    expect(alertsFor({ initial: false, added: [quote(2), order(3)] })).toEqual([
      { key: 'mail:2', title: 'New quote request', body: 'Customer 2 · 2 items' },
      { key: 'mail:3', title: 'New order SL-1003', body: '$110.00 · Customer 3' },
    ]);
  });
  test('gives a single summary when many arrive at once', () => {
    expect(alertsFor({ initial: false, added: [quote(1), quote(2), quote(3), order(4)] })).toEqual([
      { title: '4 new items', body: '3 quote requests and 1 order' },
    ]);
  });
  test('gives a single summary of what was already waiting at start-up', () => {
    expect(alertsFor({ initial: true, added: [quote(1), order(2), order(3)] })).toEqual([
      { title: '3 items waiting', body: '1 quote request and 2 orders' },
    ]);
  });
  test('names only the kind that is present', () => {
    expect(alertsFor({ initial: true, added: [order(2)] })).toEqual([
      { title: '1 item waiting', body: '1 order' },
    ]);
  });
  test('names every kind in a summary', () => {
    expect(alertsFor({ initial: true, added: [quote(1), order(2), payment(3), payment(4), xeroAlert(5)] })).toEqual([
      { title: '5 items waiting', body: '1 quote request, 1 order, 2 payments and 1 Xero alert' },
    ]);
  });
});

describe('practice items', () => {
  const at = '2026-12-09T09:00:00Z';

  test('are announced as practice', () => {
    expect(
      describeItem({ key: 'practice:1:payment', kind: 'payment', amount: '$104.50', customer: 'Jane Example', receivedAt: at, test: true }),
    ).toEqual({ title: 'Practice: Payment received', body: '$104.50 · Jane Example' });
  });

  test('do not send the owner looking for an email that does not exist', () => {
    expect(labelItem({ key: 'practice:1:xero-alert', kind: 'xero-alert', receivedAt: at, test: true }).detail).toBe(
      'Practice alert: nothing really failed',
    );
  });
});

describe('alertsFor when a sender could not be verified', () => {
  const doubtful = (item: HubItem): HubItem => ({ ...item, unverified: true });

  test('says so in the summary shown at start-up', () => {
    expect(alertsFor({ initial: true, added: [doubtful(payment(1))] })).toEqual([
      { title: '1 item waiting', body: '1 payment (sender not verified)' },
    ]);
  });

  test('says so when every one of several is doubtful', () => {
    expect(alertsFor({ initial: true, added: [doubtful(payment(1)), doubtful(payment(2))] })[0]?.body).toBe(
      '2 payments (senders not verified)',
    );
  });

  test('says how many when only some are doubtful', () => {
    const added = [doubtful(payment(1)), payment(2), quote(3), doubtful(order(4)), order(5)];
    expect(alertsFor({ initial: false, added })).toEqual([
      { title: '5 new items', body: '1 quote request, 2 orders and 2 payments (2 senders not verified)' },
    ]);
  });

  test('says nothing extra when every sender checked out', () => {
    expect(alertsFor({ initial: true, added: [payment(1), payment(2)] })[0]?.body).toBe('2 payments');
  });
});

describe('alertsFor, at the point where one-by-one becomes a summary', () => {
  test('three new items are still announced one by one', () => {
    expect(alertsFor({ initial: false, added: [quote(1), quote(2), order(3)] }).map((alert) => alert.key)).toEqual([
      'mail:1',
      'mail:2',
      'mail:3',
    ]);
  });

  test('four are announced together', () => {
    expect(alertsFor({ initial: false, added: [quote(1), quote(2), order(3), order(4)] })).toHaveLength(1);
  });
});
