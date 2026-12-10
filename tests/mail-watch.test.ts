import { describe, expect, test } from 'vitest';
import { IncompleteReading, openMessage, readMailbox, type Ask } from '../src/main/notify/mail-watch';

const SENDERS = { website: ['orders@shop.example'], stripe: [], xero: [] };
const ALL_SENDERS = {
  website: ['orders@shop.example'],
  stripe: ['notifications@payments.example'],
  xero: ['messaging-service@books.example'],
};
const WEBSITE = 'Website Orders <orders@shop.example>';

interface Call {
  method: string;
  params: Record<string, unknown>;
}

interface Answers {
  folders: unknown;
  /** What `mail.list` gives for a folder id. */
  lists?: Record<number, unknown>;
  /** What `mail.get` gives for a message id. */
  messages?: Record<number, unknown>;
}

function fakeMailcraft(answers: Answers): { ask: Ask; calls: Call[] } {
  const calls: Call[] = [];
  const ask: Ask = async (method, params = {}) => {
    calls.push({ method, params });
    if (method === 'folder.list') return answers.folders;
    if (method === 'mail.list') return answers.lists?.[params.folder as number] ?? { messages: [], unsearched: 0 };
    if (method === 'mail.get') {
      const listed = Object.values(answers.lists ?? {}).flatMap((list) => (list as { messages: Array<{ id: number }> }).messages);
      const message = answers.messages?.[params.id as number] ?? listed.find((row) => row.id === params.id);
      if (!message) throw new Error(`no message ${String(params.id)}`);
      return message;
    }
    return {};
  };
  return { ask, calls };
}

const account = (id: number, inboxId: number, unread: number) => ({
  id,
  kind: 'local',
  name: `account ${id}`,
  unread: unread + 1,
  folders: [
    { id: inboxId, kind: 'inbox', name: 'Inbox', messages: 20, unread, folders: [] },
    { id: inboxId + 1, kind: 'junk', name: 'Junk Email', messages: 3, unread: 1, folders: [] },
  ],
});

const row = (id: number, subject: string, more: Record<string, unknown> = {}) => ({
  id,
  from: WEBSITE,
  subject,
  read: false,
  received: `2026-12-01T10:00:${String(id).padStart(2, '0')}Z`,
  ...more,
});

const oneInbox = (messages: unknown[], more: Record<string, unknown> = {}): Answers => ({
  folders: { accounts: [account(1, 2, messages.length)] },
  lists: { 2: { messages, unsearched: 0, ...more } },
});

describe('readMailbox', () => {
  test('counts the unread mail in every account’s inbox, and no other folder', async () => {
    const { ask } = fakeMailcraft({ folders: { accounts: [account(1, 2, 4), account(10, 11, 2)] } });
    expect((await readMailbox(ask, SENDERS)).unreadMail).toBe(6);
  });

  test('asks each inbox for unread mail from the website, in a way that leaves the window alone', async () => {
    const { ask, calls } = fakeMailcraft({ folders: { accounts: [account(1, 2, 4), account(10, 11, 2)] } });
    await readMailbox(ask, SENDERS);
    expect(calls.filter((call) => call.method === 'mail.list').map((call) => call.params)).toEqual([
      { folder: 2, account: 1, query: 'is:unread from:orders@shop.example', limit: 200 },
      { folder: 11, account: 10, query: 'is:unread from:orders@shop.example', limit: 200 },
    ]);
  });

  test('finds the quote requests and the orders', async () => {
    const { ask } = fakeMailcraft(
      oneInbox([
        row(41, 'Quote request: Jane Example (2 items)'),
        row(42, 'NEW ORDER SL-1000 — $110.00 — John Sample'),
      ]),
    );
    const { items } = await readMailbox(ask, SENDERS);
    expect(items.map((item) => [item.kind, item.mailId, 'customer' in item ? item.customer : ''])).toEqual([
      ['quote', 41, 'Jane Example'],
      ['order', 42, 'John Sample'],
    ]);
  });

  test('leaves out mail from the website that is neither', async () => {
    const { ask } = fakeMailcraft(oneInbox([row(41, 'Your weekly summary')]));
    expect((await readMailbox(ask, SENDERS)).items).toEqual([]);
  });

  test('leaves out a message the mail program lists as read', async () => {
    const { ask } = fakeMailcraft(oneInbox([row(41, 'Quote request: Jane Example (2 items)', { read: true })]));
    expect((await readMailbox(ask, SENDERS)).items).toEqual([]);
  });

  test('counts a message once when the list shows it on two rows', async () => {
    const { ask } = fakeMailcraft(
      oneInbox([
        row(41, 'Quote request: Jane Example (2 items)'),
        row(41, 'Quote request: Jane Example (2 items)', { copy: 1 }),
      ]),
    );
    expect((await readMailbox(ask, SENDERS)).items).toHaveLength(1);
  });

  test('looks at every message of a conversation that the list shows as one row', async () => {
    const { ask, calls } = fakeMailcraft({
      ...oneInbox([row(42, 'Quote request: Jane Example (2 items)', { conversation: [42, 41, 40] })]),
      messages: {
        42: row(42, 'Quote request: Jane Example (2 items)'),
        41: row(41, 'Quote request: Jane Example (2 items)'),
        40: row(40, 'Quote request: Jane Example (2 items)', { read: true }),
      },
    });
    const { items } = await readMailbox(ask, SENDERS);
    expect(items.map((item) => item.mailId).sort()).toEqual([41, 42]);
    const fetched = calls.filter((call) => call.method === 'mail.get').map((call) => call.params.id);
    expect([...new Set(fetched)].sort()).toEqual([40, 41, 42]);
    expect(fetched).toHaveLength(3);
  });

  test('refuses a search the mail program could not finish, rather than count short', async () => {
    const { ask } = fakeMailcraft(oneInbox([row(41, 'Quote request: Jane Example (2 items)')], { unsearched: 12 }));
    await expect(readMailbox(ask, SENDERS)).rejects.toBeInstanceOf(IncompleteReading);
  });

  test('reads a mailbox with no accounts as nothing waiting', async () => {
    const { ask, calls } = fakeMailcraft({ folders: { accounts: [] } });
    expect(await readMailbox(ask, SENDERS)).toEqual({ items: [], unreadMail: 0 });
    expect(calls.map((call) => call.method)).toEqual(['folder.list']);
  });

  test('asks about the payments and accounts services as well as the website', async () => {
    const { ask, calls } = fakeMailcraft({ folders: { accounts: [account(1, 2, 0)] } });
    await readMailbox(ask, ALL_SENDERS);
    expect(calls.filter((call) => call.method === 'mail.list').map((call) => call.params.query)).toEqual([
      'is:unread from:orders@shop.example',
      'is:unread from:notifications@payments.example',
      'is:unread from:messaging-service@books.example',
    ]);
  });

  test('flags an item whose sender the mail server could not verify', async () => {
    const { ask } = fakeMailcraft({
      ...oneInbox([row(41, 'NEW ORDER SL-1000 — $110.00 — John Sample'), row(42, 'Quote request: Jane Example (2 items)')]),
      messages: {
        41: { ...row(41, 'NEW ORDER SL-1000 — $110.00 — John Sample'), warnings: [{ kind: 'failedCheck', level: 'warning', method: 'dmarc' }] },
        42: { ...row(42, 'Quote request: Jane Example (2 items)'), warnings: [{ kind: 'external', level: 'tag' }] },
      },
    });
    const { items } = await readMailbox(ask, SENDERS);
    expect(items.map((item) => [item.mailId, item.unverified ?? false])).toEqual([
      [41, true],
      [42, false],
    ]);
  });

  test('checks each item’s sender once, not on every look', async () => {
    const { ask, calls } = fakeMailcraft({
      ...oneInbox([row(41, 'Quote request: Jane Example (2 items)')]),
      messages: { 41: { ...row(41, 'Quote request: Jane Example (2 items)'), warnings: [] } },
    });
    const checked = new Map<string, boolean>();
    await readMailbox(ask, SENDERS, checked);
    await readMailbox(ask, SENDERS, checked);
    expect(calls.filter((call) => call.method === 'mail.get')).toHaveLength(1);
  });

  test('forgets the check for an item that is no longer unread', async () => {
    const answers = {
      ...oneInbox([row(41, 'Quote request: Jane Example (2 items)')]),
      messages: { 41: { ...row(41, 'Quote request: Jane Example (2 items)'), warnings: [] } },
    };
    const checked = new Map<string, boolean>();
    await readMailbox(fakeMailcraft(answers).ask, SENDERS, checked);
    expect(checked.size).toBe(1);
    await readMailbox(fakeMailcraft(oneInbox([])).ask, SENDERS, checked);
    expect(checked.size).toBe(0);
  });

  test('fails when the folder list is not in the shape it knows', async () => {
    const { ask } = fakeMailcraft({ folders: { something: 'else' } });
    await expect(readMailbox(ask, SENDERS)).rejects.toThrow('folder list');
  });
});

describe('openMessage', () => {
  test('shows the message in MailCraft, marks it read and brings MailCraft forward', async () => {
    const { ask, calls } = fakeMailcraft({ folders: {} });
    await openMessage(ask, 41);
    expect(calls).toEqual([
      { method: 'mail.select', params: { id: 41, elsewhere: true } },
      { method: 'mail.markRead', params: { ids: [41] } },
      { method: 'ui.focus', params: {} },
    ]);
  });

  test('says MailCraft was brought forward', async () => {
    const { ask } = fakeMailcraft({ folders: {} });
    expect(await openMessage(ask, 41)).toEqual({ raised: true });
  });

  test('counts the email as opened when only bringing MailCraft forward failed', async () => {
    const calls: string[] = [];
    const ask: Ask = async (method) => {
      calls.push(method);
      if (method === 'ui.focus') throw new Error('MailCraft did not answer in time');
      return {};
    };
    expect(await openMessage(ask, 41)).toEqual({ raised: false });
    expect(calls).toEqual(['mail.select', 'mail.markRead', 'ui.focus']);
  });

  test('still fails when the email could not be shown', async () => {
    const ask: Ask = async (method) => {
      if (method === 'mail.select') throw new Error('no such message');
      return {};
    };
    await expect(openMessage(ask, 41)).rejects.toThrow('no such message');
  });
});

describe('readMailbox, when MailCraft answers in a shape it does not know', () => {
  const QUOTE = 'Quote request: Jane Example (2 items)';

  test('says so plainly when there is no folder list at all', async () => {
    const { ask } = fakeMailcraft({ folders: null });
    await expect(readMailbox(ask, SENDERS)).rejects.toThrow('MailCraft sent a folder list the hub cannot read');
  });

  test('passes over an account or a folder it cannot make sense of, and still counts the rest', async () => {
    const { ask, calls } = fakeMailcraft({
      folders: {
        accounts: [
          null,
          'an account',
          { id: 'seven', folders: [{ id: 5, kind: 'inbox', unread: 9 }] },
          { id: 3, folders: 'none' },
          { id: 4, folders: [null, { id: 'x', kind: 'inbox', unread: 9 }, { id: 6, kind: 'inbox' }, { id: 7, kind: 'inbox', unread: 2 }] },
        ],
      },
    });
    // An inbox that gives no count of its unread mail adds nothing to the total.
    expect((await readMailbox(ask, SENDERS)).unreadMail).toBe(2);
    expect(calls.filter((call) => call.method === 'mail.list').map((call) => [call.params.account, call.params.folder])).toEqual([
      [4, 6],
      [4, 7],
    ]);
  });

  test.each([
    ['nothing', null],
    ['something with no messages in it', {}],
    ['messages that are not a list', { messages: 'none', unsearched: 0 }],
  ])('says so plainly when asked for a list of messages and given %s', async (_what, list) => {
    const ask: Ask = async (method) => (method === 'folder.list' ? { accounts: [account(1, 2, 1)] } : list);
    await expect(readMailbox(ask, SENDERS)).rejects.toThrow('MailCraft sent a message list the hub cannot read');
  });

  test('passes over a row it cannot make sense of, and still finds the others', async () => {
    const { ask } = fakeMailcraft({
      ...oneInbox([
        null,
        'a row',
        { id: 'forty', from: WEBSITE, subject: QUOTE, read: false },
        { id: 43, subject: QUOTE, read: false },
        { id: 44, from: WEBSITE, read: false },
        row(45, QUOTE),
      ]),
      messages: { 45: { ...row(45, QUOTE), warnings: [] } },
    });
    const { items } = await readMailbox(ask, SENDERS);
    expect(items.map((item) => item.mailId)).toEqual([45]);
  });

  test('names each item after the time its email was received, or failing that the time it was sent', async () => {
    const { ask } = fakeMailcraft(
      oneInbox([
        { id: 41, from: WEBSITE, subject: QUOTE, read: false, received: '2026-12-01T10:00:41Z', date: '2026-12-01T09:59:00Z' },
        { id: 42, from: WEBSITE, subject: QUOTE, read: false, received: 1764583200, date: '2026-12-01T09:58:00Z' },
        { id: 43, from: WEBSITE, subject: QUOTE, read: false, date: 20261201 },
      ]),
    );
    const { items } = await readMailbox(ask, SENDERS);
    expect(items.map((item) => [item.key, item.receivedAt])).toEqual([
      ['mail:41:2026-12-01T10:00:41Z', '2026-12-01T10:00:41Z'],
      ['mail:42:2026-12-01T09:58:00Z', '2026-12-01T09:58:00Z'],
      ['mail:43:', ''],
    ]);
  });

  test('does not doubt a sender when the email carries no list of warnings at all', async () => {
    const { ask } = fakeMailcraft(oneInbox([row(41, QUOTE)]));
    const { items } = await readMailbox(ask, SENDERS);
    expect(items).toHaveLength(1);
    expect(items[0]?.unverified).toBeUndefined();
  });
});
