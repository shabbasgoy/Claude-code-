import type { Notices } from '../../shared';
import type { ItemKind } from './classify';
import { labelItem } from './tracker';
import type { WatchSnapshot } from './watcher';

/** The tab each kind of item belongs to. */
const TAB_OF: Record<ItemKind, string> = {
  quote: 'admin',
  order: 'admin',
  payment: 'stripe',
  'xero-alert': 'xero',
};

const UNVERIFIED = 'MailCraft could not confirm who sent this email. Check it before acting on it.';

/**
 * The count shown on each tab: every waiting item on the Dashboard, each kind
 * on the tab of the program it came from, and unread mail on Mail.
 */
export function badgesFor(snapshot: WatchSnapshot): Record<string, number> {
  const badges: Record<string, number> = { dashboard: snapshot.items.length, admin: 0, stripe: 0, xero: 0, mail: snapshot.unreadMail };
  for (const item of snapshot.items) {
    const tab = TAB_OF[item.kind];
    badges[tab] = (badges[tab] ?? 0) + 1;
  }
  return badges;
}

/** What the Dashboard page is given to draw its list of waiting items. */
export function noticesFor(snapshot: WatchSnapshot): Notices {
  return {
    watch: snapshot.status,
    unreadMail: snapshot.unreadMail,
    items: snapshot.items.map((item) => ({
      key: item.key,
      kind: item.kind,
      ...labelItem(item),
      receivedAt: item.receivedAt,
      ...(item.unverified ? { caution: UNVERIFIED } : {}),
      ...(item.test ? { test: true } : {}),
    })),
  };
}
