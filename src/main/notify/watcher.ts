import { NotRunningError } from '../mailcraft';
import { singleFlight } from '../single-flight';
import type { HubItem } from './classify';
import type { MailboxReading } from './mail-watch';
import { ItemTracker, alertsFor, describeItem, type Alert } from './tracker';

export type WatchStatus =
  | { state: 'starting' }
  | { state: 'watching' }
  | { state: 'off'; reason: 'not-running' }
  | { state: 'off'; reason: 'problem'; message: string };

/** Whether the mail program has to be started before anything can be seen: only when nothing answered at all. */
export function needsMailcraftStarted(status: WatchStatus): boolean {
  return status.state === 'off' && status.reason === 'not-running';
}

/** Everything the badges and the dashboard show. */
export interface WatchSnapshot {
  status: WatchStatus;
  /** Website items still waiting to be opened, newest first. */
  items: HubItem[];
  unreadMail: number;
}

/** A look gives up re-reading after this many tries and corrects the last reading's mail count itself; the next timed look catches up. */
const MAX_READS_PER_LOOK = 3;

export interface WatcherDeps {
  /** Looks at the mailbox. Throws NotRunningError when the mail program is not there to ask. */
  read: () => Promise<MailboxReading>;
  /** Shows one alert to the owner. */
  alert: (alert: Alert) => void;
  /** Called whenever what is on show has changed. */
  changed: (snapshot: WatchSnapshot) => void;
}

/**
 * Keeps the counts current. Each `check()` looks at the mailbox once; the
 * owner of the watcher decides how often. When a look fails the last known
 * items stay on show, so a badge never drops to nothing just because the
 * mail program was closed.
 */
export class MailWatcher {
  private readonly tracker = new ItemTracker();
  /** Practice items from the test order. They have no email, so the mailbox never adds or removes them. */
  private practice: HubItem[] = [];
  private status: WatchStatus = { state: 'starting' };
  private unreadMail = 0;
  /** The emails opened from the hub since the current look began, oldest first; a reading taken across one of these is out of date. */
  private opened: string[] = [];
  private told = '';

  /** Look at the mailbox now. Calls made while a look is under way share that look. */
  readonly check: () => Promise<void>;

  constructor(private readonly deps: WatcherDeps) {
    this.check = singleFlight(() => this.look());
  }

  get snapshot(): WatchSnapshot {
    const items = [...this.practice, ...this.tracker.items].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    return { status: this.status, items, unreadMail: this.unreadMail };
  }

  /** Puts practice items on the list, in place of any from an earlier run, and announces them. */
  raise(items: readonly HubItem[]): void {
    this.practice = [...items];
    this.tell();
    for (const item of items) this.deps.alert({ key: item.key, ...describeItem(item) });
  }

  /** Takes an item off the list because the owner is opening it; gives the item back, or null if it was not waiting. */
  open(key: string): HubItem | null {
    const practised = this.practice.find((candidate) => candidate.key === key);
    if (practised) {
      this.practice = this.practice.filter((candidate) => candidate !== practised);
      this.tell();
      return practised;
    }
    const item = this.tracker.items.find((candidate) => candidate.key === key);
    if (!item || !this.tracker.open(key)) return null;
    this.unreadMail = Math.max(0, this.unreadMail - 1);
    this.opened.push(key);
    this.tell();
    return item;
  }

  private async look(): Promise<void> {
    let reading: MailboxReading;
    let opensBefore: number;
    this.opened = [];
    try {
      // An email opened while the mailbox was being read makes that reading out of date
      // (it would put the count back up), so the mailbox is read again.
      let reads = 0;
      do {
        opensBefore = this.opened.length;
        reading = await this.deps.read();
        reads += 1;
      } while (opensBefore !== this.opened.length && reads < MAX_READS_PER_LOOK);
    } catch (error) {
      this.status =
        error instanceof NotRunningError
          ? { state: 'off', reason: 'not-running' }
          : { state: 'off', reason: 'problem', message: error instanceof Error ? error.message : String(error) };
      this.tell();
      return;
    }
    const change = this.tracker.update(reading.items);
    // If even the last reading was overtaken by an email being opened, its count is already too high
    // by each such email it still lists as unread. Taking those off keeps the count following the
    // mailbox (other mail may have arrived meanwhile) without putting an opened email back on it.
    const listed = new Set(reading.items.map((item) => item.key));
    const openedSince = this.opened.slice(opensBefore).filter((key) => listed.has(key)).length;
    this.unreadMail = Math.max(0, reading.unreadMail - openedSince);
    this.status = { state: 'watching' };
    this.tell();
    for (const alert of alertsFor(change)) this.deps.alert(alert);
  }

  private tell(): void {
    const snapshot = this.snapshot;
    const now = JSON.stringify(snapshot);
    if (now === this.told) return;
    this.told = now;
    this.deps.changed(snapshot);
  }
}
