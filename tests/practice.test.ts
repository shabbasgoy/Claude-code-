import { describe, expect, test } from 'vitest';
import { practiceItems } from '../src/main/notify/practice';
import { badgesFor } from '../src/main/notify/present';

const at = '2026-12-09T09:00:00.000Z';
const run = { customer: 'Jane Example', itemCount: 2, paid: '$104.50' };

describe('practiceItems', () => {
  const items = practiceItems(run, at);

  test('makes one item for each program the hub watches', () => {
    expect(items.map((item) => item.kind)).toEqual(['quote', 'payment', 'xero-alert']);
  });

  test('marks every item as practice, with no email behind it', () => {
    for (const item of items) {
      expect(item.test).toBe(true);
      expect(item.mailId).toBeUndefined();
    }
  });

  test('names each item after the run, so a later run never clashes with it', () => {
    expect(items.map((item) => item.key)).toEqual([`practice:${at}:quote`, `practice:${at}:payment`, `practice:${at}:xero-alert`]);
  });

  test('carries the practice customer and what they paid', () => {
    expect(items[0]).toMatchObject({ customer: 'Jane Example', itemCount: 2 });
    expect(items[1]).toMatchObject({ customer: 'Jane Example', amount: '$104.50' });
  });

  test('puts one on each of the Admin, Stripe and Xero tabs', () => {
    expect(badgesFor({ status: { state: 'watching' }, items, unreadMail: 0 })).toEqual({ dashboard: 3, admin: 1, stripe: 1, xero: 1, mail: 0 });
  });
});
