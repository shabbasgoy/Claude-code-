/** The tabs of the window, in the order they are shown. */

import type { SignedOut } from './navigation';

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
  /**
   * What the tab tells its site it is. 'plain' (when left out) is what Chrome itself sends. 'own'
   * leaves the hub's own name in, for a site that refuses a sign-in from anything that claims to be
   * a browser it is not. Tabs that share a sign-in must say the same.
   */
  identity?: 'plain' | 'own';
  /** For a site that turns signed-out visitors away to pages outside the tab: its sign-in page to show instead. */
  signedOut?: SignedOut;
}

export interface LocalTab {
  kind: 'local';
  id: string;
  label: string;
  /** A page that ships with the program, relative to the built files. */
  page: string;
}

export type Tab = SiteTab | LocalTab;

/**
 * Where the Google tabs may go. Google's places are named one by one, never all of google.com:
 * anyone can publish a page on sites.google.com or script.google.com, and a hub window has no address
 * bar to show whose page it is. Whatever is not named here opens in the normal browser.
 */
const GOOGLE_HOSTS: readonly string[] = [
  // The apps themselves. Docs, Sheets and Slides live on docs.google.com; files fetched from Drive's preview come from drive.usercontent.
  'mail.google.com',
  'calendar.google.com',
  'drive.google.com',
  'docs.google.com',
  'drive.usercontent.google.com',
  // Signing in: Google's own sign-in pages, and the places a sign-in passes through on its way back
  // (YouTube's and the Australian one set their own cookies). A missing one would strand a sign-in half-way.
  'accounts.google.com',
  'accounts.youtube.com',
  'accounts.google.com.au',
  'myaccount.google.com',
  'gds.google.com',
  // The account menu and the grid of apps, which are frames from here and open windows of their own.
  'ogs.google.com',
];

/** Google sends signed-out visitors to its sales pages here; each Google tab shows its sign-in page instead. */
const GOOGLE_SALES_PAGES: readonly string[] = ['workspace.google.com'];

function googleTab(id: string, label: string, url: string, service: string): SiteTab {
  return {
    kind: 'site',
    id,
    label,
    url,
    hosts: GOOGLE_HOSTS,
    partition: 'persist:google',
    identity: 'own',
    signedOut: {
      awayTo: GOOGLE_SALES_PAGES,
      signIn: `https://accounts.google.com/ServiceLogin?service=${service}&continue=${encodeURIComponent(url)}`,
    },
  };
}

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
  // Google Workspace. The three share one sign-in, and open on the first account signed in.
  googleTab('gmail', 'Gmail', 'https://mail.google.com/mail/u/0/', 'mail'),
  googleTab('calendar', 'Calendar', 'https://calendar.google.com/calendar/u/0/r', 'cl'),
  googleTab('drive', 'Drive', 'https://drive.google.com/drive/u/0/my-drive', 'wise'),
];

export function tabById(id: string): Tab | undefined {
  return TABS.find((t) => t.id === id);
}

/** Each place a sign-in is kept, once, with what the tabs that share it tell their site they are. */
export function signInStores(tabs: readonly Tab[] = TABS): Array<{ partition: string; identity: 'plain' | 'own' }> {
  const stores = new Map<string, 'plain' | 'own'>();
  for (const tab of tabs) {
    if (tab.kind === 'site' && !stores.has(tab.partition)) stores.set(tab.partition, tab.identity ?? 'plain');
  }
  return [...stores].map(([partition, identity]) => ({ partition, identity }));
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
