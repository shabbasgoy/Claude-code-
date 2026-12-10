import type { Alert } from './tracker';

export interface AlertHandlers {
  /** The owner clicked the alert. */
  clicked: () => void;
  /** The alert is gone for good (closed, or it could not be shown). */
  gone: () => void;
}

/** An alert that is on screen or in the notification list. */
export interface Posted {
  close(): void;
}

export interface AlertDeps {
  /** Hands an alert to the system. Gives null when the system cannot show alerts. */
  post(alert: Alert, handlers: AlertHandlers): Posted | null;
  /** Brings the hub to the front, on the list of waiting items. */
  reveal(): void;
}

/**
 * Shows alerts and keeps hold of them, so that an alert about an item can be
 * taken out of the notification list when that item is opened.
 */
export class AlertCentre {
  private readonly live = new Set<{ key?: string; posted: Posted }>();

  constructor(private readonly deps: AlertDeps) {}

  show(alert: Alert): void {
    const entry: { key?: string; posted: Posted } = { key: alert.key, posted: { close: () => undefined } };
    let gone = false;
    const posted = this.deps.post(alert, {
      clicked: () => this.deps.reveal(),
      gone: () => {
        gone = true;
        this.live.delete(entry);
      },
    });
    if (!posted || gone) return;
    entry.posted = posted;
    this.live.add(entry);
  }

  /** Clears the alert that announced one item. */
  dismiss(key: string): void {
    for (const entry of [...this.live]) {
      if (entry.key !== key) continue;
      this.live.delete(entry);
      entry.posted.close();
    }
  }

  /** Clears the alerts about items that are no longer waiting, however they stopped waiting. Summaries stay. */
  keepOnly(waiting: ReadonlySet<string>): void {
    for (const entry of [...this.live]) {
      if (entry.key === undefined || waiting.has(entry.key)) continue;
      this.live.delete(entry);
      entry.posted.close();
    }
  }

  /** Clears every alert still showing. */
  dismissAll(): void {
    for (const entry of [...this.live]) {
      this.live.delete(entry);
      entry.posted.close();
    }
  }
}
