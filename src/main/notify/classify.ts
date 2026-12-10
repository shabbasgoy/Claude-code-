/**
 * Recognises the two kinds of email the website sends the business: a quote
 * request and a paid order. Everything here is read from the subject line and
 * the sender; the body is never needed to count or announce an item.
 */

/** What the mail program tells us about one message in a list. */
export interface MailSummary {
  id: number;
  from: string;
  subject: string;
  received?: string;
  date?: string;
  read?: boolean;
}

interface ItemBase {
  /** Stable name for the item, so it is never counted or announced twice. */
  key: string;
  mailId: number;
  customer: string;
  receivedAt: string;
}

export interface QuoteItem extends ItemBase {
  kind: 'quote';
  itemCount: number;
}

export interface OrderItem extends ItemBase {
  kind: 'order';
  orderNumber: string;
  total: string;
}

export type HubItem = QuoteItem | OrderItem;

/**
 * The address a message really came from: the part in angle brackets when
 * there is one, so a display name that merely looks like an address is ignored.
 */
export function senderAddress(from: string): string | null {
  const bracketed = /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(from)?.[1];
  if (bracketed) return bracketed.toLowerCase();
  if (from.includes('<')) return null;
  const bare = /^\s*([^\s<>"]+@[^\s<>"]+)\s*$/.exec(from)?.[1];
  return bare ? bare.toLowerCase() : null;
}

const QUOTE = /^Quote request:\s*(.+?)\s*\((\d+)\s+items?\)\s*$/i;
const ORDER = /^NEW ORDER\s+(SL-\d+)\s+[—–-]\s+(\$[\d,]+(?:\.\d{2})?)\s+[—–-]\s+(.+?)\s*$/i;

/**
 * Turns a message into a quote or an order, or null when it is neither or did
 * not come from one of the website's own sending addresses.
 */
export function classifyMessage(mail: MailSummary, websiteSenders: readonly string[]): HubItem | null {
  const sender = senderAddress(mail.from);
  if (!sender || !websiteSenders.some((address) => address.toLowerCase() === sender)) return null;

  const subject = mail.subject.trim();
  const receivedAt = mail.received ?? mail.date ?? '';
  // The time is part of the name so that a number the mail program ever reuses is not taken for an old item.
  const base = { key: `mail:${mail.id}:${receivedAt}`, mailId: mail.id, receivedAt };

  const [, quoteCustomer, quoteCount] = QUOTE.exec(subject) ?? [];
  if (quoteCustomer && quoteCount) {
    return { ...base, kind: 'quote', customer: quoteCustomer, itemCount: Number(quoteCount) };
  }
  const [, orderNumber, total, orderCustomer] = ORDER.exec(subject) ?? [];
  if (orderNumber && total && orderCustomer) {
    return { ...base, kind: 'order', orderNumber: orderNumber.toUpperCase(), total, customer: orderCustomer };
  }
  return null;
}
