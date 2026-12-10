import type { HubItem, ItemKind } from './classify';

/** What changed the last time the waiting items were looked at. */
export interface ItemChange {
  /** True for the first look after start-up. */
  initial: boolean;
  /** Items seen for the first time. */
  added: HubItem[];
}

/** One message for the Mac's notification area. `key` names the item it is about, when it is about one. */
export interface Alert {
  key?: string;
  title: string;
  body: string;
}

/** More new items than this at once are announced together rather than one by one. */
const INDIVIDUAL_ALERT_LIMIT = 3;

/**
 * Keeps the list of website items that are still waiting to be opened.
 *
 * An item waits while its email is unread. Opening it from the hub takes it
 * off the list at once; reading it in the mail program takes it off at the
 * next look. Each item is announced only the first time it is seen.
 */
export class ItemTracker {
  private waiting = new Map<string, HubItem>();
  private announced = new Set<string>();
  private opened = new Set<string>();
  private looked = false;

  /** Give the tracker the items whose emails are unread right now. */
  update(unread: readonly HubItem[]): ItemChange {
    const initial = !this.looked;
    this.looked = true;

    const unreadKeys = new Set(unread.map((item) => item.key));
    // An opened item stays hidden only until the mail program agrees it has been read.
    for (const key of this.opened) {
      if (!unreadKeys.has(key)) this.opened.delete(key);
    }

    const added: HubItem[] = [];
    const waiting = new Map<string, HubItem>();
    for (const item of unread) {
      if (this.opened.has(item.key)) continue;
      waiting.set(item.key, item);
      if (!this.announced.has(item.key)) {
        this.announced.add(item.key);
        added.push(item);
      }
    }
    this.waiting = waiting;
    return { initial, added };
  }

  /** Take an item off the list because it has just been opened from the hub. */
  open(key: string): boolean {
    if (!this.waiting.delete(key)) return false;
    this.opened.add(key);
    return true;
  }

  get count(): number {
    return this.waiting.size;
  }

  /** The waiting items, newest first. */
  get items(): HubItem[] {
    return [...this.waiting.values()].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  }
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** What each kind of item is called when several are counted together. */
const KIND_NAMES: Record<ItemKind, [one: string, many: string]> = {
  quote: ['quote request', 'quote requests'],
  order: ['order', 'orders'],
  payment: ['payment', 'payments'],
  'xero-alert': ['Xero alert', 'Xero alerts'],
};

/** How an item is named in a list: what it is, and whose. */
export function labelItem(item: HubItem): { title: string; detail: string } {
  switch (item.kind) {
    case 'quote':
      return { title: 'Quote request', detail: `${item.customer} · ${plural(item.itemCount, 'item', 'items')}` };
    case 'order':
      return { title: `Order ${item.orderNumber}`, detail: `${item.total} · ${item.customer}` };
    case 'payment':
      return { title: 'Payment received', detail: `${item.amount} · ${item.customer}` };
    case 'xero-alert':
      return {
        title: 'Xero could not deliver an email',
        detail: item.test ? 'Practice alert: nothing really failed' : 'Open it to see which address failed',
      };
  }
}

/** The title and body of the notification that announces an item. */
export function describeItem(item: HubItem): { title: string; body: string } {
  const { title, detail } = labelItem(item);
  const announced = item.kind === 'quote' || item.kind === 'order' ? `New ${title.charAt(0).toLowerCase()}${title.slice(1)}` : title;
  if (item.test) return { title: `Practice: ${announced}`, body: detail };
  return { title: item.unverified ? `${announced} (sender not verified)` : announced, body: detail };
}

function countsLine(items: readonly HubItem[]): string {
  const parts: string[] = [];
  for (const kind of Object.keys(KIND_NAMES) as ItemKind[]) {
    const count = items.filter((item) => item.kind === kind).length;
    if (count) parts.push(plural(count, ...KIND_NAMES[kind]));
  }
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** The line under a summary: how many of each kind, and a warning when any sender could not be verified. */
function summaryBody(items: readonly HubItem[]): string {
  const counts = countsLine(items);
  const doubtful = items.filter((item) => item.unverified).length;
  if (doubtful === 0) return counts;
  if (doubtful === items.length) return `${counts} (${doubtful === 1 ? 'sender' : 'senders'} not verified)`;
  return `${counts} (${plural(doubtful, 'sender', 'senders')} not verified)`;
}

/**
 * Decides what to announce for a change: nothing, one alert per new item, or
 * a single summary when the hub has just started or many arrived together.
 */
export function alertsFor(change: ItemChange): Alert[] {
  const { added, initial } = change;
  if (added.length === 0) return [];
  if (initial) {
    return [{ title: `${plural(added.length, 'item', 'items')} waiting`, body: summaryBody(added) }];
  }
  if (added.length > INDIVIDUAL_ALERT_LIMIT) {
    return [{ title: `${plural(added.length, 'new item', 'new items')}`, body: summaryBody(added) }];
  }
  return added.map((item) => ({ key: item.key, ...describeItem(item) }));
}
