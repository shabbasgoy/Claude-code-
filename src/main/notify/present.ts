import type { Notices } from '../../shared';
import { labelItem } from './tracker';
import type { WatchSnapshot } from './watcher';

/** The count shown on each tab: website items on the Dashboard, unread mail on Mail. */
export function badgesFor(snapshot: WatchSnapshot): Record<string, number> {
  return { dashboard: snapshot.items.length, mail: snapshot.unreadMail };
}

/** What the Dashboard page is given to draw its "New from the website" list. */
export function noticesFor(snapshot: WatchSnapshot): Notices {
  return {
    watch: snapshot.status,
    unreadMail: snapshot.unreadMail,
    items: snapshot.items.map((item) => ({
      key: item.key,
      kind: item.kind,
      ...labelItem(item),
      receivedAt: item.receivedAt,
    })),
  };
}
