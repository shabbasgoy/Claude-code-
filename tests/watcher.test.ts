import { describe, expect, test } from 'vitest';
import type { HubItem } from '../src/main/notify/classify';
import type { MailboxReading } from '../src/main/notify/mail-watch';
import type { Alert } from '../src/main/notify/tracker';
import { MailWatcher, needsMailcraftStarted, type WatchSnapshot } from '../src/main/notify/watcher';
import { NotRunningError } from '../src/main/mailcraft';

const quote = (n: number): HubItem => ({
  key: `mail:${n}`,
  kind: 'quote',
  mailId: n,
  customer: `Customer ${n}`,
  itemCount: 2,
  receivedAt: `2026-12-0${n}T09:00:00Z`,
});

/** A watcher fed from a list of readings; an Error in the list is a failed reading. */
function setUp(readings: Array<MailboxReading | Error>) {
  const alerts: Alert[] = [];
  const snapshots: WatchSnapshot[] = [];
  let reads = 0;
  const watcher = new MailWatcher({
    read: async () => {
      const next = readings[Math.min(reads, readings.length - 1)];
      reads += 1;
      if (next === undefined || next instanceof Error) throw next ?? new Error('no reading was set up');
      return next;
    },
    alert: (alert) => alerts.push(alert),
    changed: (snapshot) => snapshots.push(snapshot),
  });
  return { watcher, alerts, snapshots, reads: () => reads };
}

describe('MailWatcher', () => {
  test('has nothing to show before its first look', () => {
    const { watcher } = setUp([{ items: [], unreadMail: 0 }]);
    expect(watcher.snapshot).toEqual({ status: { state: 'starting' }, items: [], unreadMail: 0 });
  });

  test('lists what is waiting after a look, and says it is watching', async () => {
    const { watcher, snapshots } = setUp([{ items: [quote(1), quote(2)], unreadMail: 7 }]);
    await watcher.check();
    expect(watcher.snapshot).toEqual({
      status: { state: 'watching' },
      items: [quote(2), quote(1)],
      unreadMail: 7,
    });
    expect(snapshots.at(-1)).toEqual(watcher.snapshot);
  });

  test('announces once what was already waiting at start-up', async () => {
    const { watcher, alerts } = setUp([{ items: [quote(1), quote(2)], unreadMail: 2 }]);
    await watcher.check();
    await watcher.check();
    expect(alerts).toEqual([{ title: '2 items waiting', body: '2 quote requests' }]);
  });

  test('announces an item that arrives later', async () => {
    const { watcher, alerts } = setUp([
      { items: [], unreadMail: 0 },
      { items: [quote(1)], unreadMail: 1 },
    ]);
    await watcher.check();
    await watcher.check();
    expect(alerts).toEqual([{ key: 'mail:1', title: 'New quote request', body: 'Customer 1 · 2 items' }]);
  });

  test('keeps the last count on show when MailCraft is closed, and says it is not watching', async () => {
    const { watcher } = setUp([{ items: [quote(1)], unreadMail: 3 }, new NotRunningError('nothing is listening')]);
    await watcher.check();
    await watcher.check();
    expect(watcher.snapshot).toEqual({
      status: { state: 'off', reason: 'not-running' },
      items: [quote(1)],
      unreadMail: 3,
    });
  });

  test('gives the reason when a look fails for any other cause', async () => {
    const { watcher } = setUp([new Error('the mailbox is still opening')]);
    await watcher.check();
    expect(watcher.snapshot.status).toEqual({
      state: 'off',
      reason: 'problem',
      message: 'the mailbox is still opening',
    });
  });

  test('does not announce again what it had already announced before MailCraft was closed', async () => {
    const { watcher, alerts } = setUp([
      { items: [quote(1)], unreadMail: 1 },
      new NotRunningError('nothing is listening'),
      { items: [quote(1)], unreadMail: 1 },
    ]);
    await watcher.check();
    await watcher.check();
    await watcher.check();
    expect(alerts).toHaveLength(1);
    expect(watcher.snapshot.status).toEqual({ state: 'watching' });
  });

  test('takes an opened item off the list at once and hands it back', async () => {
    const { watcher, snapshots } = setUp([{ items: [quote(1), quote(2)], unreadMail: 2 }]);
    await watcher.check();
    const before = snapshots.length;
    expect(watcher.open('mail:1')).toEqual(quote(1));
    expect(watcher.snapshot.items).toEqual([quote(2)]);
    expect(snapshots).toHaveLength(before + 1);
  });

  test('says nothing changed when asked to open something that is not waiting', async () => {
    const { watcher, snapshots } = setUp([{ items: [quote(1)], unreadMail: 1 }]);
    await watcher.check();
    const before = snapshots.length;
    expect(watcher.open('mail:9')).toBeNull();
    expect(snapshots).toHaveLength(before);
  });

  test('takes one off the unread mail count when an item is opened', async () => {
    const { watcher } = setUp([{ items: [quote(1)], unreadMail: 5 }]);
    await watcher.check();
    watcher.open('mail:1');
    expect(watcher.snapshot.unreadMail).toBe(4);
  });

  test('looks once when asked twice at the same moment', async () => {
    const { watcher, reads } = setUp([{ items: [], unreadMail: 0 }]);
    await Promise.all([watcher.check(), watcher.check()]);
    expect(reads()).toBe(1);
  });

  test('does not report a change when a look finds everything as it was', async () => {
    const { watcher, snapshots } = setUp([{ items: [quote(1)], unreadMail: 1 }]);
    await watcher.check();
    const before = snapshots.length;
    await watcher.check();
    expect(snapshots).toHaveLength(before);
  });
});

const practice = (kind: 'quote' | 'payment', at: string): HubItem =>
  kind === 'quote'
    ? { key: `practice:${at}:quote`, kind, customer: 'Jane Example', itemCount: 2, receivedAt: at, test: true }
    : { key: `practice:${at}:payment`, kind, customer: 'Jane Example', amount: '$104.50', receivedAt: at, test: true };

describe('MailWatcher practice items', () => {
  const at = '2026-12-09T09:00:00Z';

  test('lists practice items with the real ones, newest first, and leaves the mail count alone', async () => {
    const { watcher, snapshots } = setUp([{ items: [quote(1)], unreadMail: 4 }]);
    await watcher.check();
    watcher.raise([practice('quote', at), practice('payment', at)]);
    expect(watcher.snapshot.items.map((item) => item.key)).toEqual([`practice:${at}:quote`, `practice:${at}:payment`, 'mail:1']);
    expect(watcher.snapshot.unreadMail).toBe(4);
    expect(snapshots.at(-1)).toEqual(watcher.snapshot);
  });

  test('announces each practice item as practice', async () => {
    const { watcher, alerts } = setUp([{ items: [], unreadMail: 0 }]);
    watcher.raise([practice('quote', at), practice('payment', at)]);
    expect(alerts).toEqual([
      { key: `practice:${at}:quote`, title: 'Practice: New quote request', body: 'Jane Example · 2 items' },
      { key: `practice:${at}:payment`, title: 'Practice: Payment received', body: '$104.50 · Jane Example' },
    ]);
  });

  test('keeps practice items through the next look at the mailbox', async () => {
    const { watcher } = setUp([{ items: [quote(1)], unreadMail: 1 }]);
    watcher.raise([practice('quote', at)]);
    await watcher.check();
    expect(watcher.snapshot.items.map((item) => item.key)).toEqual([`practice:${at}:quote`, 'mail:1']);
  });

  test('keeps practice items on show when MailCraft is closed', async () => {
    const { watcher } = setUp([new NotRunningError('closed')]);
    watcher.raise([practice('quote', at)]);
    await watcher.check();
    expect(watcher.snapshot.items).toHaveLength(1);
  });

  test('takes an opened practice item off the list for good, without touching the mail count', async () => {
    const { watcher } = setUp([{ items: [], unreadMail: 3 }]);
    await watcher.check();
    watcher.raise([practice('quote', at), practice('payment', at)]);
    expect(watcher.open(`practice:${at}:quote`)).toMatchObject({ kind: 'quote', test: true });
    await watcher.check();
    expect(watcher.snapshot.items.map((item) => item.key)).toEqual([`practice:${at}:payment`]);
    expect(watcher.snapshot.unreadMail).toBe(3);
  });

  test('replaces the last run’s practice items when the test is run again', () => {
    const { watcher } = setUp([{ items: [], unreadMail: 0 }]);
    watcher.raise([practice('quote', at)]);
    watcher.raise([practice('quote', '2026-12-09T10:00:00Z')]);
    expect(watcher.snapshot.items.map((item) => item.key)).toEqual(['practice:2026-12-09T10:00:00Z:quote']);
  });
});

describe('MailWatcher when an item is opened while the mailbox is being read', () => {
  test('reads again rather than put the mail count back up', async () => {
    const alerts: Alert[] = [];
    const answers: Array<(reading: MailboxReading) => void> = [];
    let reads = 0;
    const watcher = new MailWatcher({
      read: () => {
        reads += 1;
        return new Promise<MailboxReading>((resolve) => answers.push(resolve));
      },
      alert: (alert) => alerts.push(alert),
      changed: () => undefined,
    });
    const settle = async (reading: MailboxReading): Promise<void> => {
      answers.shift()?.(reading);
      await new Promise((resolve) => setTimeout(resolve, 0));
    };

    const first = watcher.check();
    await settle({ items: [quote(1), quote(2)], unreadMail: 5 });
    await first;

    const second = watcher.check(); // this look starts before the item is opened…
    expect(watcher.open('mail:1')).not.toBeNull(); // …and the owner opens one while it is under way
    expect(watcher.snapshot.unreadMail).toBe(4);
    await settle({ items: [quote(1), quote(2)], unreadMail: 5 }); // what the mailbox said before the open
    await settle({ items: [quote(2)], unreadMail: 4 }); // what it says now
    await second;

    expect(reads).toBe(3);
    expect(watcher.snapshot.unreadMail).toBe(4);
    expect(watcher.snapshot.items).toEqual([quote(2)]);
  });
});

describe('MailWatcher when items keep being opened while the mailbox is being read', () => {
  test('keeps its own mail count rather than show a reading that is already out of date', async () => {
    const answers: Array<(reading: MailboxReading) => void> = [];
    const watcher = new MailWatcher({
      read: () => new Promise<MailboxReading>((resolve) => answers.push(resolve)),
      alert: () => undefined,
      changed: () => undefined,
    });
    const settle = async (reading: MailboxReading): Promise<void> => {
      answers.shift()?.(reading);
      await new Promise((resolve) => setTimeout(resolve, 0));
    };

    const first = watcher.check();
    await settle({ items: [quote(1), quote(2), quote(3)], unreadMail: 5 });
    await first;

    // Every reading of this look is overtaken by another email being opened.
    const second = watcher.check();
    expect(watcher.open('mail:1')).not.toBeNull();
    await settle({ items: [quote(1), quote(2), quote(3)], unreadMail: 5 });
    expect(watcher.open('mail:2')).not.toBeNull();
    await settle({ items: [quote(2), quote(3)], unreadMail: 4 });
    expect(watcher.open('mail:3')).not.toBeNull();
    await settle({ items: [quote(3)], unreadMail: 3 });
    await second;

    expect(watcher.snapshot.unreadMail).toBe(2);
    expect(watcher.snapshot.items).toEqual([]);
  });

  test('still counts other mail that arrived meanwhile', async () => {
    const answers: Array<(reading: MailboxReading) => void> = [];
    const watcher = new MailWatcher({
      read: () => new Promise<MailboxReading>((resolve) => answers.push(resolve)),
      alert: () => undefined,
      changed: () => undefined,
    });
    const settle = async (reading: MailboxReading): Promise<void> => {
      answers.shift()?.(reading);
      await new Promise((resolve) => setTimeout(resolve, 0));
    };

    const first = watcher.check();
    await settle({ items: [quote(1), quote(2), quote(3)], unreadMail: 5 });
    await first;

    // Three emails are opened, one during each reading, while two ordinary emails arrive.
    const second = watcher.check();
    expect(watcher.open('mail:1')).not.toBeNull();
    await settle({ items: [quote(1), quote(2), quote(3)], unreadMail: 5 });
    expect(watcher.open('mail:2')).not.toBeNull();
    await settle({ items: [quote(2), quote(3)], unreadMail: 5 }); // one read, one arrived
    expect(watcher.open('mail:3')).not.toBeNull();
    await settle({ items: [quote(3)], unreadMail: 5 }); // another read, another arrived; the third still counted
    await second;

    // Five when the last reading was taken, less the one email opened since that the reading still counted.
    expect(watcher.snapshot.unreadMail).toBe(4);
    expect(watcher.snapshot.items).toEqual([]);
  });

  test('does not take an opened email off twice when the last reading had already left it out', async () => {
    const answers: Array<(reading: MailboxReading) => void> = [];
    const watcher = new MailWatcher({
      read: () => new Promise<MailboxReading>((resolve) => answers.push(resolve)),
      alert: () => undefined,
      changed: () => undefined,
    });
    const settle = async (reading: MailboxReading): Promise<void> => {
      answers.shift()?.(reading);
      await new Promise((resolve) => setTimeout(resolve, 0));
    };

    const first = watcher.check();
    await settle({ items: [quote(1), quote(2), quote(3)], unreadMail: 5 });
    await first;

    const second = watcher.check();
    expect(watcher.open('mail:1')).not.toBeNull();
    await settle({ items: [quote(1), quote(2), quote(3)], unreadMail: 5 });
    expect(watcher.open('mail:2')).not.toBeNull();
    await settle({ items: [quote(2), quote(3)], unreadMail: 4 });
    // The third is opened during the last reading, but the mailbox had marked it read before it answered.
    expect(watcher.open('mail:3')).not.toBeNull();
    await settle({ items: [], unreadMail: 2 });
    await second;

    expect(watcher.snapshot.unreadMail).toBe(2);
  });

  test('does not count down for ever when every look is overtaken', async () => {
    const answers: Array<(reading: MailboxReading) => void> = [];
    const watcher = new MailWatcher({
      read: () => new Promise<MailboxReading>((resolve) => answers.push(resolve)),
      alert: () => undefined,
      changed: () => undefined,
    });
    const settle = async (reading: MailboxReading): Promise<void> => {
      answers.shift()?.(reading);
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const items = [1, 2, 3, 4, 5, 6].map(quote);

    const first = watcher.check();
    await settle({ items, unreadMail: 9 });
    await first;

    // Two looks in a row, each overtaken three times, with one ordinary email arriving per reading:
    // the mailbox holds nine unread emails throughout.
    for (const look of [0, 1]) {
      const check = watcher.check();
      for (const read of [0, 1, 2]) {
        const opening = look * 3 + read + 1;
        expect(watcher.open(`mail:${opening}`)).not.toBeNull();
        await settle({ items: items.slice(opening - 1), unreadMail: 9 });
      }
      await check;
      // Nine when read, less the one just opened that the reading still counted.
      expect(watcher.snapshot.unreadMail).toBe(8);
    }
  });
});

describe('needsMailcraftStarted', () => {
  test('is true only when MailCraft is not there to ask', () => {
    expect(needsMailcraftStarted({ state: 'off', reason: 'not-running' })).toBe(true);
  });
  test('is false when MailCraft answered, even with a problem', () => {
    expect(needsMailcraftStarted({ state: 'off', reason: 'problem', message: 'the mailbox is still opening' })).toBe(false);
    expect(needsMailcraftStarted({ state: 'watching' })).toBe(false);
    expect(needsMailcraftStarted({ state: 'starting' })).toBe(false);
  });
});

describe('MailWatcher when the count of unread mail reaches nought', () => {
  test('shows none when the mailbox has none', async () => {
    const { watcher } = setUp([{ items: [], unreadMail: 0 }]);
    await watcher.check();
    expect(watcher.snapshot.unreadMail).toBe(0);
  });

  test('goes down to none when the only unread email is opened', async () => {
    const { watcher } = setUp([{ items: [quote(1)], unreadMail: 1 }]);
    await watcher.check();
    watcher.open('mail:1');
    expect(watcher.snapshot.unreadMail).toBe(0);
  });
});
