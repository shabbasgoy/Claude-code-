import { describe, expect, test } from 'vitest';
import { IncompleteReading, openMessage, readMailbox, type Ask } from '../src/main/notify/mail-watch';

const SENDERS = ['orders@shop.example'];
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
      const message = answers.messages?.[params.id as number];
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
    expect(items.map((item) => [item.kind, item.mailId, item.customer])).toEqual([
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
        41: row(41, 'Quote request: Jane Example (2 items)'),
        40: row(40, 'Quote request: Jane Example (2 items)', { read: true }),
      },
    });
    const { items } = await readMailbox(ask, SENDERS);
    expect(items.map((item) => item.mailId).sort()).toEqual([41, 42]);
    expect(calls.filter((call) => call.method === 'mail.get').map((call) => call.params)).toEqual([{ id: 41 }, { id: 40 }]);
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
});
