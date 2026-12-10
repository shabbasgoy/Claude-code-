import type { HubItem } from './classify';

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

/** How an item is named in a list: what it is, and whose. */
export function labelItem(item: HubItem): { title: string; detail: string } {
  if (item.kind === 'quote') {
    return { title: 'Quote request', detail: `${item.customer} · ${plural(item.itemCount, 'item', 'items')}` };
  }
  return { title: `Order ${item.orderNumber}`, detail: `${item.total} · ${item.customer}` };
}

/** The title and body of the notification that announces an item. */
export function describeItem(item: HubItem): { title: string; body: string } {
  const { title, detail } = labelItem(item);
  return { title: `New ${title.charAt(0).toLowerCase()}${title.slice(1)}`, body: detail };
}

function countsLine(items: readonly HubItem[]): string {
  const quotes = items.filter((item) => item.kind === 'quote').length;
  const orders = items.length - quotes;
  const parts: string[] = [];
  if (quotes) parts.push(plural(quotes, 'quote request', 'quote requests'));
  if (orders) parts.push(plural(orders, 'order', 'orders'));
  return parts.join(' and ');
}

/**
 * Decides what to announce for a change: nothing, one alert per new item, or
 * a single summary when the hub has just started or many arrived together.
 */
export function alertsFor(change: ItemChange): Alert[] {
  const { added, initial } = change;
  if (added.length === 0) return [];
  if (initial) {
    return [{ title: `${added.length} waiting from the website`, body: countsLine(added) }];
  }
  if (added.length > INDIVIDUAL_ALERT_LIMIT) {
    return [{ title: `${added.length} new from the website`, body: countsLine(added) }];
  }
  return added.map((item) => ({ key: item.key, ...describeItem(item) }));
}
