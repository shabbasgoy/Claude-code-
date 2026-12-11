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

/** The requests for one sender's unread mail, as distinct from the counts of all unread mail. */
const bySender = (calls: Call[]): Call[] =>
  calls.filter((call) => call.method === 'mail.list' && String(call.params.query).includes('from:'));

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
    expect(bySender(calls).map((call) => call.params)).toEqual([
      { folder: 2, account: 1, query: 'is:unread from:orders@shop.example', limit: 10_000 },
      { folder: 11, account: 10, query: 'is:unread from:orders@shop.example', limit: 10_000 },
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
    expect([...new Set(calls.map((call) => call.method))]).toEqual(['folder.list']);
  });

  test('asks about the payments and accounts services as well as the website', async () => {
    const { ask, calls } = fakeMailcraft({ folders: { accounts: [account(1, 2, 0)] } });
    await readMailbox(ask, ALL_SENDERS);
    expect(bySender(calls).map((call) => call.params.query)).toEqual([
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

  /** The mail server's own results, which MailCraft reads from an email's headers once it has them. */
  const SERVER_SAYS_FINE = { spf: 'pass', dkim: 'pass', dmarc: 'pass' };
  const FAILED = [{ kind: 'failedCheck', level: 'warning', method: 'dmarc' }];

  test('checks a sender once the mail server’s results are in, not on every look', async () => {
    const { ask, calls } = fakeMailcraft({
      ...oneInbox([row(41, 'Quote request: Jane Example (2 items)')]),
      messages: { 41: { ...row(41, 'Quote request: Jane Example (2 items)'), warnings: [], authentication: SERVER_SAYS_FINE } },
    });
    const checked = new Map<string, boolean>();
    await readMailbox(ask, SENDERS, checked);
    await readMailbox(ask, SENDERS, checked);
    expect(calls.filter((call) => call.method === 'mail.get')).toHaveLength(1);
  });

  test('checks a sender that failed once, not on every look', async () => {
    const order = row(41, 'NEW ORDER SL-1000 — $110.00 — John Sample');
    const { ask, calls } = fakeMailcraft({ ...oneInbox([order]), messages: { 41: { ...order, warnings: FAILED } } });
    const checked = new Map<string, boolean>();
    await readMailbox(ask, SENDERS, checked);
    const again = await readMailbox(ask, SENDERS, checked);
    expect(again.items[0]?.unverified).toBe(true);
    expect(calls.filter((call) => call.method === 'mail.get')).toHaveLength(1);
  });

  test('asks again about a sender that looked fine while MailCraft had only the listing of the email', async () => {
    // MailCraft lists an email of a Microsoft, Exchange or JMAP account before it has the email's
    // headers, and until then it has no failed check to report.
    const quote = row(41, 'Quote request: Jane Example (2 items)');
    const checked = new Map<string, boolean>();
    const listedOnly = fakeMailcraft({ ...oneInbox([quote]), messages: { 41: { ...quote, warnings: [{ kind: 'external', level: 'tag' }] } } });
    expect((await readMailbox(listedOnly.ask, SENDERS, checked)).items[0]?.unverified).toBeUndefined();
    // Next look: the whole email has come down, and the server's verdict with it.
    const whole = fakeMailcraft({ ...oneInbox([quote]), messages: { 41: { ...quote, warnings: [...FAILED, { kind: 'external', level: 'tag' }] } } });
    expect((await readMailbox(whole.ask, SENDERS, checked)).items[0]?.unverified).toBe(true);
  });

  test('asks again about an email found inside a conversation that had no results from the mail server yet', async () => {
    const top = row(42, 'Quote request: Jane Example (2 items)', { conversation: [42, 41] });
    const inside = row(41, 'NEW ORDER SL-1000 — $110.00 — John Sample');
    const checked = new Map<string, boolean>();
    const settled = { 42: { ...top, warnings: [], authentication: SERVER_SAYS_FINE } };
    const listedOnly = fakeMailcraft({ ...oneInbox([top]), messages: { ...settled, 41: { ...inside, warnings: [] } } });
    const first = await readMailbox(listedOnly.ask, SENDERS, checked);
    expect(first.items.find((item) => item.mailId === 41)?.unverified).toBeUndefined();
    const whole = fakeMailcraft({ ...oneInbox([top]), messages: { ...settled, 41: { ...inside, warnings: FAILED } } });
    const second = await readMailbox(whole.ask, SENDERS, checked);
    expect(second.items.find((item) => item.mailId === 41)?.unverified).toBe(true);
  });

  test('keeps asking, once in each look, while MailCraft has no results from the mail server', async () => {
    const { ask, calls } = fakeMailcraft({
      ...oneInbox([row(41, 'Quote request: Jane Example (2 items)')]),
      messages: { 41: { ...row(41, 'Quote request: Jane Example (2 items)'), warnings: [] } },
    });
    const checked = new Map<string, boolean>();
    await readMailbox(ask, SENDERS, checked);
    expect(calls.filter((call) => call.method === 'mail.get')).toHaveLength(1);
    await readMailbox(ask, SENDERS, checked);
    expect(calls.filter((call) => call.method === 'mail.get')).toHaveLength(2);
  });

  test('forgets the check for an item that is no longer unread', async () => {
    const answers = {
      ...oneInbox([row(41, 'Quote request: Jane Example (2 items)')]),
      messages: { 41: { ...row(41, 'Quote request: Jane Example (2 items)'), warnings: [], authentication: SERVER_SAYS_FINE } },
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
  /** What MailCraft's window is showing, as far as opening an email goes. */
  interface Showing {
    module: 'mail' | 'calendar' | 'people' | 'tasks';
    /** The File view, which takes the whole window. */
    file: boolean;
    readingPane: 'right' | 'bottom' | 'off';
    /** A message is being written in the reading pane. */
    writingInPane: boolean;
    dialog: string | null;
    question: Record<string, unknown> | null;
  }

  /**
   * A MailCraft that behaves as the real one did when tried: selecting an email marks it read there
   * and then unless the reading pane is off, whatever else the window is showing; only view.mail
   * puts Mail in front and only ui.backstage leaves the File view; a message being written in the
   * reading pane stays there, and so does a dialog or a question.
   */
  function mailcraftShowing(start: Partial<Showing> = {}) {
    const showing: Showing = { module: 'mail', file: false, readingPane: 'right', writingInPane: false, dialog: null, question: null, ...start };
    const calls: Call[] = [];
    const read = new Set<number>();
    let selected: number[] = [];
    const ask: Ask = async (method, params = {}) => {
      calls.push({ method, params });
      switch (method) {
        case 'ui.inspect':
          return {
            ui: { backstage: showing.file },
            view: { module: showing.module, readingPane: showing.readingPane },
            selection: { messages: selected },
            beingWritten: showing.writingInPane ? [{ compose: 1, current: true, window: null, pane: true }] : [],
            dialog: showing.dialog,
            agentQuestion: showing.question,
          };
        case 'ui.backstage':
          // As the real one: with no value it switches the File view over.
          showing.file = typeof params.value === 'boolean' ? params.value : !showing.file;
          return { value: showing.file, page: 'info' };
        case 'view.mail':
          showing.module = 'mail';
          return { module: 'mail' };
        case 'mail.select':
          selected = [params.id as number];
          if (showing.readingPane !== 'off') read.add(params.id as number);
          return {};
        case 'mail.markRead':
          for (const id of params.ids as number[]) read.add(id);
          return {};
        default:
          return {};
      }
    };
    /** Whether the reading pane is showing this email, with nothing of MailCraft's over it. */
    const onScreen = (id: number): boolean =>
      showing.module === 'mail' &&
      !showing.file &&
      showing.readingPane !== 'off' &&
      !showing.writingInPane &&
      showing.dialog === null &&
      showing.question === null &&
      selected.length === 1 &&
      selected[0] === id;
    return { ask, calls, onScreen, isRead: (id: number): boolean => read.has(id), selected: (): number[] => selected };
  }

  /** The same MailCraft, except that it refuses one method. */
  const refusing =
    (ask: Ask, refused: string, why: string): Ask =>
    async (method, params) => {
      if (method === refused) throw new Error(why);
      return ask(method, params);
    };

  const methods = (calls: Call[]): string[] => calls.map((call) => call.method);

  const SHOWN_AFTER_ALL: Array<[string, Partial<Showing>]> = [
    ['the Calendar', { module: 'calendar' }],
    ['People', { module: 'people' }],
    ['Tasks', { module: 'tasks' }],
    ['the File view', { file: true }],
    ['the File view over the Calendar', { module: 'calendar', file: true }],
  ];
  const IN_THE_WAY: Array<[string, Partial<Showing>, string]> = [
    ['a message is being written in the reading pane', { writingInPane: true }, 'A message is being written where MailCraft would show the email'],
    ['the reading pane is switched off', { readingPane: 'off' }, 'The reading pane is switched off'],
    ['a dialog is open', { dialog: 'rules' }, 'A dialog is open'],
    ['MailCraft is asking a question', { question: { command: 'ui.closeToTray', needs: 'settings' } }, 'waiting for the answer to a question'],
  ];
  const EVERY_STATE: Array<[string, Partial<Showing>]> = [
    ['Mail', {}],
    ...SHOWN_AFTER_ALL,
    ...IN_THE_WAY.map(([what, start]): [string, Partial<Showing>] => [what, start]),
  ];

  test('looks at the window and puts Mail in front before it selects the email, marks it read and brings MailCraft forward', async () => {
    const { ask, calls } = mailcraftShowing();
    await openMessage(ask, 41);
    expect(calls).toEqual([
      { method: 'ui.inspect', params: {} },
      { method: 'ui.backstage', params: { value: false } },
      { method: 'view.mail', params: {} },
      { method: 'mail.select', params: { id: 41, elsewhere: true } },
      { method: 'mail.markRead', params: { ids: [41] } },
      { method: 'ui.focus', params: {} },
    ]);
  });

  test.each(SHOWN_AFTER_ALL)('shows the email when MailCraft was on %s', async (_what, start) => {
    const { ask, onScreen, isRead } = mailcraftShowing(start);
    expect(await openMessage(ask, 41)).toEqual({ raised: true });
    expect(onScreen(41)).toBe(true);
    expect(isRead(41)).toBe(true);
  });

  test.each(IN_THE_WAY)('leaves the email alone and says why when %s', async (_what, start, why) => {
    const { ask, calls, isRead, selected } = mailcraftShowing(start);
    await expect(openMessage(ask, 41)).rejects.toThrow(why);
    expect(isRead(41)).toBe(false);
    expect(selected()).toEqual([]);
    expect(methods(calls)).toEqual(['ui.inspect']);
  });

  test.each(EVERY_STATE)('marks the email read only if it is on screen (%s)', async (_what, start) => {
    const { ask, onScreen, isRead } = mailcraftShowing(start);
    await openMessage(ask, 41).catch(() => undefined);
    expect(isRead(41)).toBe(onScreen(41));
  });

  test.each([
    ['say what its window is showing', 'ui.inspect'],
    ['leave the File view', 'ui.backstage'],
    ['put Mail in front', 'view.mail'],
  ])('does not select the email when MailCraft will not %s', async (_what, refused) => {
    const { ask, calls, isRead } = mailcraftShowing({ module: 'calendar', file: true });
    await expect(openMessage(refusing(ask, refused, 'not allowed'), 41)).rejects.toThrow('not allowed');
    expect(isRead(41)).toBe(false);
    expect(methods(calls)).not.toContain('mail.select');
    expect(methods(calls)).not.toContain('mail.markRead');
  });

  test('does not select the email when it cannot read what MailCraft says of its window', async () => {
    // This one answers {} to everything it does not know, ui.inspect included.
    const { ask, calls } = fakeMailcraft({ folders: {} });
    await expect(openMessage(ask, 41)).rejects.toThrow('MailCraft did not say what its window is showing');
    expect(methods(calls)).toEqual(['ui.inspect']);
  });

  test('says MailCraft was brought forward', async () => {
    const { ask } = mailcraftShowing();
    expect(await openMessage(ask, 41)).toEqual({ raised: true });
  });

  test('counts the email as opened when only bringing MailCraft forward failed', async () => {
    const { ask, onScreen, isRead } = mailcraftShowing({ module: 'tasks' });
    expect(await openMessage(refusing(ask, 'ui.focus', 'MailCraft did not answer in time'), 41)).toEqual({ raised: false });
    expect(onScreen(41)).toBe(true);
    expect(isRead(41)).toBe(true);
  });

  test('still fails when the email could not be shown', async () => {
    const { ask, calls, isRead } = mailcraftShowing();
    await expect(openMessage(refusing(ask, 'mail.select', 'no such message'), 41)).rejects.toThrow('no such message');
    expect(isRead(41)).toBe(false);
    expect(methods(calls)).not.toContain('mail.markRead');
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
    expect(bySender(calls).map((call) => [call.params.account, call.params.folder])).toEqual([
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

describe('readMailbox, when a filter on MailCraft’s window hides part of the inbox', () => {
  const QUOTE = 'Quote request: Jane Example (2 items)';

  /**
   * A MailCraft whose inbox says it holds `inInbox` unread emails while its lists hold `listed`
   * of them. Each is a list of answers, one per time of asking, the last one repeated.
   */
  function windowShowing(inInbox: number[], listed: number[], messages: Array<{ id: number }> = []) {
    const calls: Call[] = [];
    let folderLooks = 0;
    let counts = 0;
    const ask: Ask = async (method, params = {}) => {
      calls.push({ method, params });
      if (method === 'folder.list') {
        const unread = inInbox[Math.min(folderLooks, inInbox.length - 1)] ?? 0;
        folderLooks += 1;
        return { accounts: [account(1, 2, unread)] };
      }
      if (method === 'mail.list' && params.query === 'is:unread') {
        const total = listed[Math.min(counts, listed.length - 1)] ?? 0;
        counts += 1;
        // As MailCraft does: every row there is, up to the limit asked for.
        const rows = Array.from({ length: Math.min(total, params.limit as number) }, (_, n) => row(900 + n, 'Something else'));
        return { messages: rows, total, rows: total, unsearched: 0 };
      }
      if (method === 'mail.list') return { messages, total: messages.length, rows: messages.length, unsearched: 0 };
      if (method === 'mail.get') return { ...messages.find((message) => message.id === params.id), warnings: [] };
      return {};
    };
    return { ask, calls };
  }

  test('does not take a list the filter emptied for an inbox with nothing waiting', async () => {
    const { ask } = windowShowing([3], [0]);
    await expect(readMailbox(ask, SENDERS)).rejects.toBeInstanceOf(IncompleteReading);
  });

  test('says what is in the way', async () => {
    const { ask } = windowShowing([3], [1]);
    await expect(readMailbox(ask, SENDERS)).rejects.toThrow('MailCraft is showing only part of the inbox');
  });

  test('reads as usual when every unread email is listed', async () => {
    const { ask } = windowShowing([3], [3], [row(41, QUOTE)]);
    const reading = await readMailbox(ask, SENDERS);
    expect(reading.items.map((item) => item.mailId)).toEqual([41]);
    expect(reading.unreadMail).toBe(3);
  });

  test('finds out by asking only for a count, and leaves the window alone', async () => {
    const { ask, calls } = windowShowing([3], [3]);
    await readMailbox(ask, SENDERS);
    const counts = calls.filter((call) => call.method === 'mail.list' && call.params.query === 'is:unread');
    expect(counts[0]?.params).toEqual({ folder: 2, account: 1, query: 'is:unread', limit: 1 });
    expect(calls.map((call) => call.method).filter((method) => method !== 'folder.list' && method !== 'mail.list')).toEqual([]);
  });

  test('is not troubled when more is listed than the inbox said, as when an email has just arrived', async () => {
    const { ask } = windowShowing([3], [4]);
    await expect(readMailbox(ask, SENDERS)).resolves.toMatchObject({ items: [] });
  });

  test('looks once more before saying so, in case an email was read in that moment', async () => {
    // First the inbox says 3 and the list holds 2; asked again, both say 2.
    const { ask } = windowShowing([3, 2], [2]);
    expect((await readMailbox(ask, SENDERS)).unreadMail).toBe(2);
  });

  test('notices a filter that was switched on while it was reading', async () => {
    // Everything is listed before the items are read, and nothing after.
    const { ask } = windowShowing([3], [3, 0]);
    await expect(readMailbox(ask, SENDERS)).rejects.toBeInstanceOf(IncompleteReading);
  });

  test('does not trust a count MailCraft had no time to finish', async () => {
    const ask: Ask = async (method, params = {}) => {
      if (method === 'folder.list') return { accounts: [account(1, 2, 3)] };
      if (params.query === 'is:unread') return { messages: [], total: 3, rows: 3, unsearched: 5 };
      return { messages: [], total: 0, rows: 0, unsearched: 0 };
    };
    await expect(readMailbox(ask, SENDERS)).rejects.toBeInstanceOf(IncompleteReading);
  });
});

describe('readMailbox, when MailCraft shows mail as conversations', () => {
  const QUOTE = 'Quote request: Jane Example (2 items)';
  const other = (id: number, more: Record<string, unknown> = {}) => row(id, 'About my quote', { from: 'Jane <jane@customer.example>', ...more });

  /**
   * A MailCraft whose inbox says it holds `inInbox` unread emails, and whose list of them has
   * `rows`. Its own total is `total`: with "Show as Conversations" on, a conversation counts as one.
   */
  function listing(inInbox: number, total: number, rows: unknown[], more: Record<string, unknown> = {}) {
    const calls: Call[] = [];
    const ask: Ask = async (method, params = {}) => {
      calls.push({ method, params });
      if (method === 'folder.list') return { accounts: [account(1, 2, inInbox)] };
      if (method === 'mail.list' && params.query === 'is:unread') {
        return { messages: rows.slice(0, params.limit as number), total, rows: rows.length, unsearched: 0, ...more };
      }
      if (method === 'mail.list') return { messages: [row(41, QUOTE)], total: 1, rows: 1, unsearched: 0 };
      if (method === 'mail.get') return { ...row(41, QUOTE), warnings: [] };
      return {};
    };
    const fullLists = (): Call[] =>
      calls.filter((call) => call.method === 'mail.list' && call.params.query === 'is:unread' && call.params.limit !== 1);
    return { ask, calls, fullLists };
  }

  test('is not misled by a conversation, which MailCraft counts as one however many unread emails it holds', async () => {
    // Three unread emails: two of them in one conversation, so MailCraft's total says two.
    const { ask } = listing(3, 2, [other(50, { conversation: [50, 51] }), row(41, QUOTE)]);
    const reading = await readMailbox(ask, SENDERS);
    expect(reading.items.map((item) => item.mailId)).toEqual([41]);
    expect(reading.unreadMail).toBe(3);
  });

  test('still notices a filter that hides part of the inbox', async () => {
    const { ask } = listing(4, 2, [other(50, { conversation: [50, 51] }), row(41, QUOTE)]);
    await expect(readMailbox(ask, SENDERS)).rejects.toThrow('MailCraft is showing only part of the inbox');
  });

  test('counts every email in a group folded into one row', async () => {
    const { ask } = listing(5, 2, [other(50, { collapsed: [50, 51, 52, 53], collapsedCount: 4 }), row(41, QUOTE)]);
    expect((await readMailbox(ask, SENDERS)).unreadMail).toBe(5);
  });

  test('does not count an email twice when it is listed under a second category', async () => {
    const { ask } = listing(3, 2, [other(50), other(50, { copy: 1 }), row(41, QUOTE)]);
    await expect(readMailbox(ask, SENDERS)).rejects.toBeInstanceOf(IncompleteReading);
  });

  test('counts an email whose row is marked as its first', async () => {
    const { ask } = listing(3, 2, [other(50, { copy: 0 }), other(51, { copy: 0 }), row(41, QUOTE, { copy: 0 })]);
    expect((await readMailbox(ask, SENDERS)).unreadMail).toBe(3);
  });

  test('gives up after asking twice', async () => {
    const { ask, calls } = listing(4, 2, [other(50, { conversation: [50, 51] }), row(41, QUOTE)]);
    await expect(readMailbox(ask, SENDERS)).rejects.toBeInstanceOf(IncompleteReading);
    expect(calls.filter((call) => call.method === 'folder.list')).toHaveLength(2);
  });

  test('does not count again the emails listed under their open conversation', async () => {
    const open = [other(50, { conversation: [50, 51], open: true }), other(50, { under: 50, copy: 1 }), other(51, { under: 50 })];
    const { ask } = listing(4, 2, [...open, row(41, QUOTE)]);
    await expect(readMailbox(ask, SENDERS)).rejects.toBeInstanceOf(IncompleteReading);
  });

  test('asks for the whole list only when the count comes up short', async () => {
    const enough = listing(2, 2, [other(50), row(41, QUOTE)]);
    await readMailbox(enough.ask, SENDERS);
    expect(enough.fullLists()).toEqual([]);

    const short = listing(3, 2, [other(50, { conversation: [50, 51] }), row(41, QUOTE)]);
    await readMailbox(short.ask, SENDERS);
    // Once before the items are read and once after.
    expect(short.fullLists().map((call) => call.params)).toEqual([
      { folder: 2, account: 1, query: 'is:unread', limit: 10_000 },
      { folder: 2, account: 1, query: 'is:unread', limit: 10_000 },
    ]);
  });

  test('when there are more rows than one list carries it cannot count them, and takes nothing to be missing', async () => {
    const { ask } = listing(30_000, 12_000, [other(50, { conversation: [50, 51] }), row(41, QUOTE)], { rows: 12_000 });
    expect((await readMailbox(ask, SENDERS)).unreadMail).toBe(30_000);
  });

  test('does not trust a whole list MailCraft had no time to finish', async () => {
    const ask: Ask = async (method, params = {}) => {
      if (method === 'folder.list') return { accounts: [account(1, 2, 3)] };
      if (params.query === 'is:unread' && params.limit === 1) return { messages: [], total: 2, rows: 2, unsearched: 0 };
      if (params.query === 'is:unread') return { messages: [other(50, { conversation: [50, 51] }), other(52)], total: 2, rows: 2, unsearched: 4 };
      return { messages: [], total: 0, rows: 0, unsearched: 0 };
    };
    await expect(readMailbox(ask, SENDERS)).rejects.toThrow('had not finished searching');
  });
});

describe('readMailbox, when one sender has more unread mail than a list will hold', () => {
  const QUOTE = 'Quote request: Jane Example (2 items)';

  test('asks for as many rows as MailCraft will give', async () => {
    const { ask, calls } = fakeMailcraft({ folders: { accounts: [account(1, 2, 4)] } });
    await readMailbox(ask, SENDERS);
    const lists = calls.filter((call) => call.method === 'mail.list' && String(call.params.query).includes('from:'));
    expect(lists.map((call) => call.params.limit)).toEqual([10_000]);
  });

  test('does not trust a list that MailCraft says is shorter than what there is', async () => {
    const { ask } = fakeMailcraft(oneInbox([row(41, QUOTE), row(42, QUOTE)], { rows: 3, total: 3 }));
    const failure = await readMailbox(ask, SENDERS).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(IncompleteReading);
    expect((failure as Error).message).toContain('more unread mail from one sender than it can list');
  });

  test('trusts a list that holds every row MailCraft says there is', async () => {
    const { ask } = fakeMailcraft(oneInbox([row(41, QUOTE), row(42, QUOTE)], { rows: 2, total: 2 }));
    expect((await readMailbox(ask, SENDERS)).items).toHaveLength(2);
  });

  test('does not trust a group folded into one row when only some of its emails are named', async () => {
    const { ask } = fakeMailcraft({
      ...oneInbox([row(41, QUOTE, { collapsed: [41, 42], collapsedCount: 3 })]),
      messages: { 41: row(41, QUOTE), 42: row(42, QUOTE) },
    });
    await expect(readMailbox(ask, SENDERS)).rejects.toBeInstanceOf(IncompleteReading);
  });

  test('reads a folded group whose emails are all named', async () => {
    const { ask } = fakeMailcraft({
      ...oneInbox([row(41, QUOTE, { collapsed: [41, 42], collapsedCount: 2 })]),
      messages: { 41: row(41, QUOTE), 42: row(42, QUOTE) },
    });
    expect((await readMailbox(ask, SENDERS)).items.map((item) => item.mailId).sort()).toEqual([41, 42]);
  });
});
