import { describe, expect, test } from 'vitest';
import { AlertCentre, type AlertHandlers } from '../src/main/notify/alert-centre';
import type { Alert } from '../src/main/notify/tracker';

interface Posted {
  alert: Alert;
  handlers: AlertHandlers;
  closed: number;
}

function setUp(options: { supported?: boolean } = {}) {
  const posted: Posted[] = [];
  let revealed = 0;
  const centre = new AlertCentre({
    post: (alert, handlers) => {
      if (options.supported === false) return null;
      const entry: Posted = { alert, handlers, closed: 0 };
      posted.push(entry);
      return { close: () => (entry.closed += 1) };
    },
    reveal: () => (revealed += 1),
  });
  return { centre, posted, revealed: () => revealed };
}

const forItem = (n: number): Alert => ({ key: `mail:${n}`, title: 'New quote request', body: `Customer ${n} · 2 items` });
const summary: Alert = { title: '3 waiting from the website', body: '3 quote requests' };

describe('AlertCentre', () => {
  test('posts each alert to the system', () => {
    const { centre, posted } = setUp();
    centre.show(forItem(1));
    centre.show(summary);
    expect(posted.map((entry) => entry.alert)).toEqual([forItem(1), summary]);
  });

  test('brings the hub forward when an alert is clicked', () => {
    const { centre, posted, revealed } = setUp();
    centre.show(forItem(1));
    posted[0]?.handlers.clicked();
    expect(revealed()).toBe(1);
  });

  test('clears an item’s alert once the item has been opened', () => {
    const { centre, posted } = setUp();
    centre.show(forItem(1));
    centre.show(forItem(2));
    centre.dismiss('mail:1');
    expect(posted.map((entry) => entry.closed)).toEqual([1, 0]);
  });

  test('does nothing when asked to clear an alert it never posted', () => {
    const { centre, posted } = setUp();
    centre.show(forItem(1));
    centre.dismiss('mail:9');
    expect(posted[0]?.closed).toBe(0);
  });

  test('does not clear twice an alert the owner already closed', () => {
    const { centre, posted } = setUp();
    centre.show(forItem(1));
    posted[0]?.handlers.gone();
    centre.dismiss('mail:1');
    expect(posted[0]?.closed).toBe(0);
  });

  test('clears every alert, summaries too, when nothing is left waiting', () => {
    const { centre, posted } = setUp();
    centre.show(forItem(1));
    centre.show(summary);
    centre.dismissAll();
    expect(posted.map((entry) => entry.closed)).toEqual([1, 1]);
    centre.dismissAll();
    expect(posted.map((entry) => entry.closed)).toEqual([1, 1]);
  });

  test('forgets an alert the system gave up on while posting it', () => {
    let closed = 0;
    const centre = new AlertCentre({
      post: (_alert, handlers) => {
        handlers.gone();
        return { close: () => (closed += 1) };
      },
      reveal: () => undefined,
    });
    centre.show(forItem(1));
    centre.dismiss('mail:1');
    expect(closed).toBe(0);
  });

  test('carries on when the system cannot show alerts', () => {
    const { centre } = setUp({ supported: false });
    expect(() => {
      centre.show(forItem(1));
      centre.dismiss('mail:1');
      centre.dismissAll();
    }).not.toThrow();
  });
});

describe('AlertCentre.keepOnly', () => {
  test('clears the alerts of items that are no longer waiting and keeps the rest', () => {
    const { centre, posted } = setUp();
    centre.show(forItem(1));
    centre.show(forItem(2));
    centre.show(summary);
    centre.keepOnly(new Set(['mail:2']));
    expect(posted.map((entry) => entry.closed)).toEqual([1, 0, 0]);
  });

  test('does not clear the same alert twice', () => {
    const { centre, posted } = setUp();
    centre.show(forItem(1));
    centre.keepOnly(new Set());
    centre.keepOnly(new Set());
    centre.dismissAll();
    expect(posted[0]?.closed).toBe(1);
  });
});
