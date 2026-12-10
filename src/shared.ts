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
}

export type NavAction = 'back' | 'forward' | 'reload' | 'home' | 'external';

export type MailcraftStatus =
  | { state: 'opening' }
  | { state: 'focused' }
  | { state: 'started'; executable: string }
  | { state: 'not-found'; looked: string[] }
  | { state: 'error'; message: string };

export interface HubApi {
  getState(): Promise<HubState>;
  onState(listener: (state: HubState) => void): void;
  select(id: string): void;
  nav(action: NavAction): void;
  openMailcraft(): Promise<MailcraftStatus>;
  onMailcraft(listener: (status: MailcraftStatus) => void): void;
}

export const CHANNELS = {
  getState: 'hub:get-state',
  state: 'hub:state',
  select: 'hub:select',
  nav: 'hub:nav',
  openMailcraft: 'hub:open-mailcraft',
  mailcraft: 'hub:mailcraft',
} as const;
