/**
 * The stand-in mail program used by the app tests is only useful if it behaves
 * the way the hub's own client and mailbox reader expect. These tests hold it
 * to that, using the real client code from src/.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { ControlError, NotRunningError, callControl, controlKeyPath } from '../src/main/mailcraft';
import { IncompleteReading, openMessage, readMailbox, type Ask } from '../src/main/notify/mail-watch';
import type { Senders } from '../src/main/notify/classify';
import { FakeMailcraft, type FakeMail } from './app/fake-mailcraft';

const SENDERS: Senders = {
  website: ['orders@shop.example'],
  stripe: ['notifications@payments.example'],
  xero: ['messaging-service@books.example'],
};

const mailbox = (): FakeMail[] => [
  { id: 1, from: 'Example Shop <orders@shop.example>', subject: 'Quote request: Jane Example (2 items)', read: false, received: '2026-01-05T01:00:00Z' },
  { id: 2, from: 'orders@shop.example', subject: 'Quote request: Old Customer (1 item)', read: true, received: '2026-01-04T01:00:00Z' },
  { id: 3, from: '"orders@shop.example" <someone@elsewhere.example>', subject: 'Quote request: Impostor (9 items)', read: false, received: '2026-01-05T02:00:00Z' },
  { id: 4, from: 'Friend <friend@elsewhere.example>', subject: 'Lunch?', read: false, received: '2026-01-05T03:00:00Z' },
  { id: 5, from: 'orders@shop.example', subject: 'Quote request: Doubtful Sender (3 items)', read: false, received: '2026-01-05T04:00:00Z', failedCheck: true },
];

let fake: FakeMailcraft;
let ask: Ask;

beforeEach(async () => {
  fake = new FakeMailcraft(mailbox());
  await fake.start();
  ask = (method, params) => callControl({ port: fake.port, key: fake.key, method, params, timeoutMs: 2000 });
});

afterEach(async () => {
  await fake.stop();
});

describe('the stand-in mail program', () => {
  test('proves it holds the key, then answers a request that carries the key', async () => {
    await expect(ask('ui.focus')).resolves.toEqual({});
    expect(fake.challenges).toBe(1);
    expect(fake.calls).toEqual([{ method: 'ui.focus', params: {}, carriedKey: true }]);
  });

  test('a client with the wrong key is not answered, and never sends its key', async () => {
    const wrong = callControl({ port: fake.port, key: 'not-the-key', method: 'folder.list', timeoutMs: 2000 });
    await expect(wrong).rejects.toThrow(ControlError);
    expect(fake.calls).toEqual([]);
    expect(fake.received).toHaveLength(1);
    expect(fake.received.join('\n')).not.toContain('not-the-key');
  });

  test('when it cannot prove itself the real client stops before sending the key', async () => {
    fake.proves = false;
    await expect(ask('folder.list')).rejects.toThrow('could not prove it is MailCraft');
    expect(fake.calls).toEqual([]);
    // Not even on the line that asks for the proof.
    expect(fake.received).toHaveLength(1);
    expect(fake.received.join('\n')).not.toContain(fake.key);
  });

  test('once stopped, the client reports that nothing is running', async () => {
    await fake.stop();
    await expect(ask('folder.list')).rejects.toThrow(NotRunningError);
  });

  test('the real mailbox reader finds the unread items and counts the unread mail', async () => {
    const reading = await readMailbox(ask, SENDERS);
    expect(reading.unreadMail).toBe(4);
    expect(reading.items.map((item) => [item.kind, item.mailId, item.unverified ?? false])).toEqual([
      ['quote', 1, false],
      ['quote', 5, true],
    ]);
  });

  test('with a filter on its window, the real mailbox reader says so rather than report nothing waiting', async () => {
    fake.flaggedOnly = true;
    await expect(readMailbox(ask, SENDERS)).rejects.toThrow('showing only part of the inbox');
  });

  test('a list says how many emails there are in all, however few the limit let through', async () => {
    await expect(ask('mail.list', { folder: 10, account: 1, query: 'is:unread', limit: 1 })).resolves.toMatchObject({
      total: 4,
      rows: 4,
      unsearched: 0,
    });
  });

  test('a search by sender also returns a look-alike display name, as a real search would', async () => {
    const list = (await ask('mail.list', { folder: 10, account: 1, query: 'is:unread from:orders@shop.example', limit: 200 })) as {
      messages: { id: number }[];
    };
    expect(list.messages.map((message) => message.id)).toEqual([1, 3, 5]);
  });

  test('opening a message looks at the window, puts Mail in front, selects it, marks it read and raises the window', async () => {
    await expect(openMessage(ask, 1)).resolves.toEqual({ raised: true });
    expect(fake.calls.map((call) => [call.method, call.params])).toEqual([
      ['ui.inspect', {}],
      ['ui.backstage', { value: false }],
      ['view.mail', {}],
      ['mail.select', { id: 1, elsewhere: true }],
      ['mail.markRead', { ids: [1] }],
      ['ui.focus', {}],
    ]);
    expect(fake.mails.find((mail) => mail.id === 1)?.read).toBe(true);
    expect(fake.unread).toBe(3);
  });

  test('while it is still searching, the reader refuses to trust the list', async () => {
    fake.stillSearching = true;
    await expect(readMailbox(ask, SENDERS)).rejects.toThrow(IncompleteReading);
  });

  test('a message that does not exist is refused', async () => {
    await expect(ask('mail.get', { id: 99 })).rejects.toThrow('no message 99');
  });

  test('its key file is written where the hub looks for it', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fake-mc-'));
    try {
      const file = await fake.writeKeyFile(dir);
      expect(file).toBe(controlKeyPath(dir, fake.port, process.platform));
      expect((await readFile(file, 'utf8')).trim()).toBe(fake.key);
      await fake.removeKeyFile(dir);
      await expect(readFile(file, 'utf8')).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
