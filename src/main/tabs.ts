/** The tabs of the window, in the order they are shown. */

export interface SiteTab {
  kind: 'site';
  id: string;
  label: string;
  /** The page the tab opens on, and returns to with Home. */
  url: string;
  /** Domains the tab may browse; anything else opens in the normal browser. */
  hosts: readonly string[];
  /** Where the sign-in is kept. Tabs with the same partition share one sign-in. */
  partition: string;
}

export interface LocalTab {
  kind: 'local';
  id: string;
  label: string;
  /** A page that ships with the program, relative to the built files. */
  page: string;
}

export type Tab = SiteTab | LocalTab;

export const TABS: readonly Tab[] = [
  { kind: 'local', id: 'dashboard', label: 'Dashboard', page: 'dashboard.html' },
  {
    kind: 'site',
    id: 'website',
    label: 'Website',
    url: 'https://slingin.com.au/',
    hosts: ['slingin.com.au'],
    partition: 'persist:slingin',
  },
  {
    kind: 'site',
    id: 'admin',
    label: 'Admin',
    url: 'https://slingin.com.au/admin',
    hosts: ['slingin.com.au'],
    partition: 'persist:slingin',
  },
  {
    kind: 'site',
    id: 'xero',
    label: 'Xero',
    url: 'https://go.xero.com/',
    hosts: ['xero.com'],
    partition: 'persist:xero',
  },
  {
    kind: 'site',
    id: 'stripe',
    label: 'Stripe',
    url: 'https://dashboard.stripe.com/',
    hosts: ['stripe.com'],
    partition: 'persist:stripe',
  },
  { kind: 'local', id: 'mail', label: 'Mail', page: 'mail.html' },
  {
    kind: 'site',
    id: 'claude',
    label: 'Claude',
    url: 'https://claude.ai/',
    hosts: ['claude.ai', 'claude.com'],
    partition: 'persist:claude',
  },
];

export function tabById(id: string): Tab | undefined {
  return TABS.find((t) => t.id === id);
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where the tab strip and the page sit inside the window's content area. */
export function layout(size: { width: number; height: number }, chromeHeight: number): { chrome: Rect; page: Rect } {
  return {
    chrome: { x: 0, y: 0, width: size.width, height: chromeHeight },
    page: { x: 0, y: chromeHeight, width: size.width, height: Math.max(0, size.height - chromeHeight) },
  };
}
