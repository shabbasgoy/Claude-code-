import { allSenders, classifyMessage, type HubItem, type MailSummary, type Senders } from './classify';

/** Asks the running mail program one thing and gives back its answer. */
export type Ask = (method: string, params?: Record<string, unknown>) => Promise<unknown>;

/** What one look at the mailbox found. */
export interface MailboxReading {
  /** The items whose emails are unread. */
  items: HubItem[];
  /** Unread messages in the inboxes, of any kind. */
  unreadMail: number;
}

/**
 * The mail program's lists may not hold everything: it ran out of time searching, a filter on its
 * window hides part of the inbox, or there is more than one list can carry.
 */
export class IncompleteReading extends Error {
  override name = 'IncompleteReading';
}

/** The most rows MailCraft gives in one list, however many are asked for. */
const LIST_LIMIT = 10_000;

const HIDDEN =
  'MailCraft is showing only part of the inbox (a filter or a category is switched on in its window), so the hub cannot see all the unread mail';
const TOO_MANY = 'MailCraft has more unread mail from one sender than it can list';

interface Inbox {
  folder: number;
  account: number;
  unread: number;
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null;
const numbers = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((entry): entry is number => typeof entry === 'number') : [];

function inboxes(folderList: unknown): Inbox[] {
  if (!isObject(folderList) || !Array.isArray(folderList.accounts)) {
    throw new Error('MailCraft sent a folder list the hub cannot read');
  }
  const found: Inbox[] = [];
  for (const account of folderList.accounts) {
    if (!isObject(account) || typeof account.id !== 'number' || !Array.isArray(account.folders)) continue;
    for (const folder of account.folders) {
      if (isObject(folder) && folder.kind === 'inbox' && typeof folder.id === 'number') {
        found.push({ folder: folder.id, account: account.id, unread: typeof folder.unread === 'number' ? folder.unread : 0 });
      }
    }
  }
  return found;
}

/** One list of an inbox's messages, refused when it is not a list or the search behind it was not finished. */
async function listOf(ask: Ask, inbox: Inbox, query: string, limit: number): Promise<Json & { messages: unknown[] }> {
  const list = await ask('mail.list', { folder: inbox.folder, account: inbox.account, query, limit });
  if (!isObject(list) || !Array.isArray(list.messages)) {
    throw new Error('MailCraft sent a message list the hub cannot read');
  }
  if (typeof list.unsearched === 'number' && list.unsearched > 0) {
    throw new IncompleteReading('MailCraft had not finished searching the inbox');
  }
  return list as Json & { messages: unknown[] };
}

/**
 * How many unread emails the inbox's list holds, each one counted. Asked only when MailCraft's own
 * total comes up short, because that total counts a conversation as one email, however many unread
 * emails are in it, while "Show as Conversations" is on.
 */
async function unreadListed(ask: Ask, inbox: Inbox): Promise<number> {
  const list = await listOf(ask, inbox, 'is:unread', LIST_LIMIT);
  // More rows than one list carries cannot be counted, so nothing is known to be missing.
  if (typeof list.rows === 'number' && list.rows > list.messages.length) return Number.POSITIVE_INFINITY;
  let count = 0;
  for (const row of list.messages) {
    if (!isObject(row)) continue;
    // An email's second row (under another category, or under its open conversation) is not another email.
    if (row.under !== undefined || (typeof row.copy === 'number' && row.copy > 0)) continue;
    if (typeof row.collapsedCount === 'number') count += row.collapsedCount;
    else count += Array.isArray(row.conversation) ? row.conversation.length : 1;
  }
  return count;
}

/**
 * The inboxes, once MailCraft's lists are seen to hold all of their unread mail.
 *
 * A list of a named folder is still drawn through the filter and the category chosen in MailCraft's
 * window, so with "Flagged" switched on every list comes back short or empty, and nothing in it
 * says so. What gives it away is that the lists then hold fewer unread emails than the inbox
 * counts. An email read between the two questions would look the same, so they are asked twice.
 */
async function inboxesInFull(ask: Ask): Promise<Inbox[]> {
  for (let attempt = 1; ; attempt += 1) {
    const found = inboxes(await ask('folder.list', {}));
    let short = false;
    for (const inbox of found) {
      const all = await listOf(ask, inbox, 'is:unread', 1);
      if (typeof all.total !== 'number' || all.total >= inbox.unread) continue;
      if ((await unreadListed(ask, inbox)) < inbox.unread) short = true;
    }
    if (!short) return found;
    if (attempt === 2) throw new IncompleteReading(HIDDEN);
  }
}

function summary(value: unknown): MailSummary | null {
  if (!isObject(value) || typeof value.id !== 'number') return null;
  if (typeof value.from !== 'string' || typeof value.subject !== 'string') return null;
  return {
    id: value.id,
    from: value.from,
    subject: value.subject,
    read: value.read === true,
    received: typeof value.received === 'string' ? value.received : undefined,
    date: typeof value.date === 'string' ? value.date : undefined,
  };
}

/** Whether the mail program's own checks say the sender may not be who the message claims. */
function failedSenderCheck(message: unknown): boolean {
  if (!isObject(message) || !Array.isArray(message.warnings)) return false;
  return message.warnings.some((warning) => isObject(warning) && warning.kind === 'failedCheck');
}

/**
 * Whether the answer carries the mail server's own word on the sender: a failed check, or the
 * server's results as MailCraft read them from the email's headers. Without either, MailCraft may
 * only have what the server's list said of the email, and its headers are still to come.
 */
function hasServerVerdict(message: unknown): boolean {
  return failedSenderCheck(message) || (isObject(message) && isObject(message.authentication));
}

/**
 * Looks at the mailbox through MailCraft's control port: how much mail is
 * unread, and which unread messages are ones the hub counts. Only reads; the
 * owner's window, folder and selection are left as they are.
 *
 * `checked` remembers, by item key, whether an item's sender failed the mail
 * server's checks, so a message is not fetched for that on every look. A failed
 * check is remembered at once. "Nothing wrong" is remembered only when the answer
 * carries the mail server's results: MailCraft lists an email of a Microsoft,
 * Exchange or JMAP account before it has the email's headers, and until they
 * arrive it has no failed check to report, so such an item is asked about again.
 */
export async function readMailbox(
  ask: Ask,
  senders: Senders,
  checked: Map<string, boolean> = new Map(),
): Promise<MailboxReading> {
  const found = await inboxesInFull(ask);
  const items = new Map<string, HubItem>();
  const looked = new Set<number>();
  /** Items MailCraft gave no server verdict for in this look: they are asked about again at the next one. */
  const unsettled = new Set<string>();
  const note = (key: string, message: unknown): void => {
    checked.set(key, failedSenderCheck(message));
    if (!hasServerVerdict(message)) unsettled.add(key);
  };

  const consider = (mail: MailSummary | null, fetched?: unknown): void => {
    if (!mail || looked.has(mail.id)) return;
    looked.add(mail.id);
    if (mail.read) return;
    const item = classifyMessage(mail, senders);
    if (!item) return;
    // A message fetched whole already carries the verdict on its sender.
    if (fetched !== undefined && !checked.has(item.key)) note(item.key, fetched);
    items.set(item.key, item);
  };

  for (const inbox of found) {
    for (const sender of allSenders(senders)) {
      const list = await listOf(ask, inbox, `is:unread from:${sender}`, LIST_LIMIT);
      const rows = list.messages;
      // MailCraft says how many rows there are, and gives no more of them than the limit.
      if (typeof list.rows === 'number' && list.rows > rows.length) throw new IncompleteReading(TOO_MANY);
      for (const row of rows) consider(summary(row));
      // A conversation (or a folded group) is one row that stands for several messages.
      for (const row of rows) {
        if (!isObject(row)) continue;
        // A folded group names no more of its messages than the limit either.
        if (typeof row.collapsedCount === 'number' && row.collapsedCount > numbers(row.collapsed).length) {
          throw new IncompleteReading(TOO_MANY);
        }
        for (const id of [...numbers(row.conversation), ...numbers(row.collapsed)]) {
          if (looked.has(id)) continue;
          const message = await ask('mail.get', { id });
          consider(summary(message), message);
        }
      }
    }
  }

  // A filter switched on while the lists were being read would have cut them short.
  await inboxesInFull(ask);

  for (const item of items.values()) {
    if (!checked.has(item.key) && item.mailId !== undefined) {
      note(item.key, await ask('mail.get', { id: item.mailId }));
    }
    if (checked.get(item.key)) item.unverified = true;
  }
  for (const key of [...checked.keys()]) {
    // "No warning" is only kept once the mail server's results are in; until then it may just be too early to say.
    if (!items.has(key) || unsettled.has(key)) checked.delete(key);
  }

  return { items: [...items.values()], unreadMail: found.reduce((sum, inbox) => sum + inbox.unread, 0) };
}

/**
 * What stands where MailCraft would show an email, or over it, going by what `ui.inspect` says of
 * its window; null when nothing does. An answer that cannot be read counts as something in the way.
 */
function inTheWay(showing: unknown): string | null {
  const unreadable = 'MailCraft did not say what its window is showing';
  if (!isObject(showing)) return unreadable;
  const { view, beingWritten, dialog, agentQuestion } = showing;
  if (!isObject(view) || typeof view.readingPane !== 'string' || !Array.isArray(beingWritten)) return unreadable;
  if (beingWritten.some((message) => isObject(message) && message.pane === true)) {
    return 'A message is being written where MailCraft would show the email. Finish it or close it there, then press Open again';
  }
  if (view.readingPane === 'off') return 'The reading pane is switched off in MailCraft. Switch it on there, then press Open again';
  if (dialog !== null && dialog !== undefined) return 'A dialog is open in MailCraft. Close it there, then press Open again';
  if (agentQuestion !== null && agentQuestion !== undefined) {
    return 'MailCraft is waiting for the answer to a question. Answer it there, then press Open again';
  }
  return null;
}

/**
 * Shows a message in MailCraft and marks it read. Once that has worked the
 * email counts as opened: failing to bring MailCraft's window forward
 * afterwards is reported, not treated as a failed open.
 *
 * MailCraft marks an email read as it is selected, whatever its window is showing at that moment,
 * and selecting leaves the Calendar, People, Tasks and the File view where they are. So the window
 * is looked at and put on Mail first: anything that fails before the email is selected leaves it
 * unread, and still waiting.
 */
export async function openMessage(ask: Ask, mailId: number): Promise<{ raised: boolean }> {
  const blocked = inTheWay(await ask('ui.inspect', {}));
  if (blocked) throw new Error(blocked);
  await ask('ui.backstage', { value: false });
  await ask('view.mail', {});
  await ask('mail.select', { id: mailId, elsewhere: true });
  await ask('mail.markRead', { ids: [mailId] });
  try {
    await ask('ui.focus', {});
    return { raised: true };
  } catch {
    return { raised: false };
  }
}
