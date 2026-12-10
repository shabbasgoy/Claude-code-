/**
 * Recognises the emails the hub counts and announces: a quote request or a
 * paid order from the website, a payment notice from Stripe, and a notice
 * from Xero that one of its emails could not be delivered. Everything is read
 * from the subject line and the sender; the body is never needed.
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

/** The addresses each kind of email comes from. */
export interface Senders {
  website: readonly string[];
  stripe: readonly string[];
  xero: readonly string[];
}

interface ItemBase {
  /** Stable name for the item, so it is never counted or announced twice. */
  key: string;
  /** The email behind the item. A practice item has none. */
  mailId?: number;
  receivedAt: string;
  /** The mail server could not confirm the sender is who it says. */
  unverified?: true;
  /** A practice item made by the test order, not a real one. */
  test?: true;
}

export interface QuoteItem extends ItemBase {
  kind: 'quote';
  customer: string;
  itemCount: number;
}

export interface OrderItem extends ItemBase {
  kind: 'order';
  customer: string;
  orderNumber: string;
  total: string;
}

export interface PaymentItem extends ItemBase {
  kind: 'payment';
  customer: string;
  amount: string;
}

/** Xero telling the owner that an email it sent for them bounced. */
export interface XeroAlertItem extends ItemBase {
  kind: 'xero-alert';
}

export type HubItem = QuoteItem | OrderItem | PaymentItem | XeroAlertItem;
export type ItemKind = HubItem['kind'];

/** The longest "Name <address>" line the hub will read: room for a long display name and the longest address. */
const LONGEST_SENDER = 1_000;

/**
 * The address a message really came from: the part in angle brackets when
 * there is one, so a display name that merely looks like an address is ignored.
 */
export function senderAddress(from: string): string | null {
  // An address is at most 254 characters. Anything far longer is not a sender the hub knows, and
  // the patterns below are slow on it (seconds for a line of tens of thousands of @ signs).
  if (from.length > LONGEST_SENDER) return null;
  const bracketed = /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(from)?.[1];
  if (bracketed) return bracketed.toLowerCase();
  if (from.includes('<')) return null;
  const bare = /^\s*([^\s<>"]+@[^\s<>"]+)\s*$/.exec(from)?.[1];
  return bare ? bare.toLowerCase() : null;
}

const listed = (value: string | undefined): string[] | undefined =>
  value ? value.split(',').map((address) => address.trim()).filter(Boolean) : undefined;

/**
 * The addresses to watch: the website's own orders mailbox and the addresses
 * Stripe and Xero send from, each replaceable by a setting.
 */
export function sendersFrom(env: Record<string, string | undefined>, websiteHost: string | undefined): Senders {
  return {
    website: listed(env.SLINGIN_HUB_WEBSITE_SENDERS) ?? (websiteHost ? [`orders@${websiteHost}`] : []),
    stripe: listed(env.SLINGIN_HUB_STRIPE_SENDERS) ?? ['notifications@stripe.com'],
    xero: listed(env.SLINGIN_HUB_XERO_SENDERS) ?? ['messaging-service@post.xero.com'],
  };
}

/** Every address worth asking the mail program about, lower-cased, once each. */
export function allSenders(senders: Senders): string[] {
  const all = [...senders.website, ...senders.stripe, ...senders.xero].map((address) => address.trim().toLowerCase());
  return [...new Set(all.filter(Boolean))];
}

const QUOTE = /^Quote request:\s*(.+?)\s*\((\d+)\s+items?\)\s*$/i;
const ORDER = /^NEW ORDER\s+(SL-\d+)\s+[—–-]\s+(\$[\d,]+(?:\.\d{2})?)\s+[—–-]\s+(.+?)\s*$/i;
// The customer's name may itself contain " for ", so it runs to the last one.
const PAYMENT = /^Payment of\s+((?:[A-Z]{1,3})?\$[\d,]+(?:\.\d{1,2})?)\s+from\s+(.+)\s+for\s+.+$/i;
const XERO_UNDELIVERED = /^Xero message delivery failure notification\s*$/i;

const sentBy = (sender: string, addresses: readonly string[]): boolean =>
  addresses.some((address) => address.trim().toLowerCase() === sender);

/** Turns a message into an item, or null when it is not one the hub counts. */
export function classifyMessage(mail: MailSummary, senders: Senders): HubItem | null {
  const sender = senderAddress(mail.from);
  if (!sender) return null;

  // Runs of spaces become one space. The patterns below are slow on long runs (seconds for a few
  // thousand spaces), and a subject can come from anyone.
  const subject = mail.subject.trim().replace(/\s+/g, ' ');
  const receivedAt = mail.received ?? mail.date ?? '';
  // The time is part of the name so that a number the mail program ever reuses is not taken for an old item.
  const base = { key: `mail:${mail.id}:${receivedAt}`, mailId: mail.id, receivedAt };

  if (sentBy(sender, senders.website)) {
    const [, quoteCustomer, quoteCount] = QUOTE.exec(subject) ?? [];
    if (quoteCustomer && quoteCount) {
      return { ...base, kind: 'quote', customer: quoteCustomer, itemCount: Number(quoteCount) };
    }
    const [, orderNumber, total, orderCustomer] = ORDER.exec(subject) ?? [];
    if (orderNumber && total && orderCustomer) {
      return { ...base, kind: 'order', orderNumber: orderNumber.toUpperCase(), total, customer: orderCustomer };
    }
  }
  if (sentBy(sender, senders.stripe)) {
    const [, amount, customer] = PAYMENT.exec(subject) ?? [];
    if (amount && customer) return { ...base, kind: 'payment', amount, customer: customer.trim() };
  }
  if (sentBy(sender, senders.xero) && XERO_UNDELIVERED.test(subject)) {
    return { ...base, kind: 'xero-alert' };
  }
  return null;
}
