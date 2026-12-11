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
  /** The address of the page on show; empty for the hub's own pages. */
  address: string;
  /** How many things are waiting behind each tab, by tab id. Tabs with nothing waiting are left out or zero. */
  badges: Record<string, number>;
}

/** The text of a count badge: nothing for zero, and no more than two digits. */
export function badgeText(count: number): string {
  if (!Number.isFinite(count) || count < 1) return '';
  return count > 99 ? '99+' : String(Math.floor(count));
}

/**
 * The number key that chooses a tab, by its place in the list (the first is 0). Only the first nine
 * have one: 0 already means Actual Size.
 */
export function shortcutDigit(place: number): string | undefined {
  return Number.isInteger(place) && place >= 0 && place < 9 ? String(place + 1) : undefined;
}

const NAV_ACTIONS = ['back', 'forward', 'reload', 'home', 'external'] as const;
export type NavAction = (typeof NAV_ACTIONS)[number];

/** Whether a request from a page names one of the five buttons beside the tabs. */
export function isNavAction(value: unknown): value is NavAction {
  return (NAV_ACTIONS as readonly unknown[]).includes(value);
}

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

/** One thing that has not been opened yet: a website quote request or order, a Stripe payment, a Xero alert. */
export interface NoticeItem {
  key: string;
  kind: 'quote' | 'order' | 'payment' | 'xero-alert';
  title: string;
  detail: string;
  receivedAt: string;
  /** A warning to show with the item, when there is one. */
  caution?: string;
  /** True for a practice item made by the test order. */
  test?: boolean;
}

/** What the Dashboard shows under "Waiting for you". */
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

/** One line of the practice order's story: something done, or a rule proved by trying to break it. */
export interface PracticeStep {
  title: string;
  detail: string;
  /** The program the step would happen in once the hub is connected to it. */
  where: string;
  ok: boolean;
  /** True for a rule that was tested rather than a step that was taken. */
  check?: true;
}

export interface PracticeDocument {
  title: string;
  number: string;
  to: string;
  deliverTo?: string[];
  lines: { quantity: number; code: string; description: string; unit: string; amount: string }[];
  totals: { label: string; value: string }[];
}

export interface PracticeEmail {
  label: string;
  to: string;
  subject: string;
  body: string;
}

/** What a practice run of one order produced. Nothing in it is real. */
export interface TestOrderResult {
  ok: boolean;
  steps: PracticeStep[];
  documents: PracticeDocument[];
  emails: PracticeEmail[];
  customer: string;
  itemCount: number;
  paid: string;
}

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
  /** Runs one made-up order through every step. Nothing is created, charged or emailed. */
  runTestOrder(): Promise<TestOrderResult>;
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
  runTestOrder: 'hub:run-test-order',
} as const;
