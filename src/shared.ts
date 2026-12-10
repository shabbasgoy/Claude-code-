/** Shapes passed between the main process and the program's own pages. */

export const APP_NAME = 'Slingin Equipment HUB';

export interface TabInfo {
  id: string;
  label: string;
  kind: 'site' | 'local';
}

export interface HubState {
  tabs: TabInfo[];
  activeId: string;
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
  /** Whether the active tab is a website (back, forward, reload and home apply). */
  browsable: boolean;
  /** How many things are waiting behind each tab, by tab id. Tabs with nothing waiting are left out or zero. */
  badges: Record<string, number>;
}

/** The text of a count badge: nothing for zero, and no more than two digits. */
export function badgeText(count: number): string {
  if (!Number.isFinite(count) || count < 1) return '';
  return count > 99 ? '99+' : String(Math.floor(count));
}

export type NavAction = 'back' | 'forward' | 'reload' | 'home' | 'external';

export type MailcraftStatus =
  | { state: 'opening' }
  | { state: 'focused' }
  | { state: 'started'; executable: string }
  | { state: 'not-found'; looked: string[] }
  | { state: 'error'; message: string };

/** Whether the hub can currently see new mail, and if not, why. */
export type WatchState =
  | { state: 'starting' }
  | { state: 'watching' }
  | { state: 'off'; reason: 'not-running' }
  | { state: 'off'; reason: 'problem'; message: string };

/** One website quote request or order that has not been opened yet. */
export interface NoticeItem {
  key: string;
  kind: 'quote' | 'order';
  title: string;
  detail: string;
  receivedAt: string;
}

/** What the Dashboard shows under "New from the website". */
export interface Notices {
  watch: WatchState;
  items: NoticeItem[];
  unreadMail: number;
}

export type OpenItemResult =
  | { state: 'opened' }
  | { state: 'gone' }
  | { state: 'mail-closed' }
  | { state: 'failed'; message: string };

export type TestNotificationResult =
  | { state: 'shown' }
  | { state: 'sent' }
  | { state: 'unsupported' }
  | { state: 'failed'; message: string };

export interface HubApi {
  getState(): Promise<HubState>;
  onState(listener: (state: HubState) => void): void;
  select(id: string): void;
  nav(action: NavAction): void;
  openMailcraft(): Promise<MailcraftStatus>;
  onMailcraft(listener: (status: MailcraftStatus) => void): void;
  getNotices(): Promise<Notices>;
  onNotices(listener: (notices: Notices) => void): void;
  /** Opens a waiting item's email in MailCraft and takes it off the count. */
  openItem(key: string): Promise<OpenItemResult>;
  testNotification(): Promise<TestNotificationResult>;
}

export const CHANNELS = {
  getState: 'hub:get-state',
  state: 'hub:state',
  select: 'hub:select',
  nav: 'hub:nav',
  openMailcraft: 'hub:open-mailcraft',
  mailcraft: 'hub:mailcraft',
  getNotices: 'hub:get-notices',
  notices: 'hub:notices',
  openItem: 'hub:open-item',
  testNotification: 'hub:test-notification',
} as const;
