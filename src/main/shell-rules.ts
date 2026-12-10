/** Small decisions about the window that need no Electron, so they can be tested. */

/**
 * What the window's close button does. On a Mac the app keeps running with
 * its window out of sight, so the window is hidden and every tab stays exactly
 * as it was; it only really closes when the app is quitting.
 */
export function closeAction(platform: NodeJS.Platform, quitting: boolean): 'hide' | 'close' {
  return platform === 'darwin' && !quitting ? 'hide' : 'close';
}

/**
 * The window given to a page that asks for a new one. A page can ask for a
 * window with no frame, always on top, or that cannot be closed; these fixed
 * settings win over whatever it asked for.
 */
export function popupWindowOptions() {
  return {
    width: 1100,
    height: 800,
    autoHideMenuBar: true,
    frame: true,
    show: true,
    closable: true,
    movable: true,
    resizable: true,
    minimizable: true,
    alwaysOnTop: false,
    transparent: false,
    kiosk: false,
    fullscreen: false,
    skipTaskbar: false,
    opacity: 1,
    titleBarStyle: 'default',
  } as const;
}

/**
 * Lets at most `limit` things through in any span of `perMs`. Used so a page
 * cannot flood the owner's browser with tabs. Call with the current time.
 */
export function openGate(limit: number, perMs: number): (now: number) => boolean {
  let allowed: number[] = [];
  return (now) => {
    allowed = allowed.filter((time) => now - time < perMs);
    if (allowed.length >= limit) return false;
    allowed.push(now);
    return true;
  };
}

/**
 * Remembers that the app has been asked to quit, so the Mac window closes for
 * real instead of hiding. A quit can be called off (a page with unsaved
 * changes may refuse to close); once the app is in use again the intent is
 * forgotten, so closing the window goes back to hiding it.
 */
export class QuitIntent {
  private quitting = false;

  begin(): void {
    this.quitting = true;
  }

  resumed(): void {
    this.quitting = false;
  }

  get active(): boolean {
    return this.quitting;
  }
}

/**
 * Whether Back, Forward, Reload, Home and zoom from the menu should act on the
 * hub's tabs: only when the hub window is there to be seen and no pop-up is
 * in front, so nothing changes in a tab the owner is not looking at.
 */
export function shortcutsReachHub(hub: { visible: boolean; minimized: boolean; otherWindowInFront: boolean } | undefined): boolean {
  return hub !== undefined && hub.visible && !hub.minimized && !hub.otherWindowInFront;
}

/** How many pop-up windows the tabs may have open between them. */
/** The only things a site in a tab may use: copying to the clipboard, and going full screen. */
const SITE_MAY_USE: ReadonlySet<string> = new Set(['clipboard-sanitized-write', 'fullscreen']);

/**
 * Whether a site may use something the browser guards (the camera, the location, notifications…).
 * The same answer is given when a site asks and when it only looks to see what it already has,
 * so a site is never told it holds a permission it was not given.
 */
export function siteMayUse(permission: string): boolean {
  return SITE_MAY_USE.has(permission);
}

export const MAX_POPUPS = 8;

/** Whether a page may open one more window. A page stuck in a loop cannot fill the screen. */
export function mayOpenPopup(open: number, limit: number = MAX_POPUPS): boolean {
  return open < limit;
}

/** The button that lets a page be left, in `leaveQuestion`. */
export const LEAVE = 0;

/**
 * What to ask when a page says it has unsaved changes and is about to be
 * closed, reloaded or left. Without asking, the page's refusal would silently
 * block the close; staying is the default so nothing is lost by a stray key.
 */
export function leaveQuestion(tab?: string) {
  return {
    type: 'question' as const,
    buttons: ['Leave', 'Stay'],
    defaultId: 1,
    cancelId: 1,
    message: tab ? `Leave ${tab}?` : 'Leave this page?',
    detail: 'The page says it has changes that have not been saved.',
  };
}

/**
 * What closing the hub's window, or quitting, has to do first. A real close
 * takes every tab with it, so each open page is asked before anything goes;
 * once none is left open there is nothing more to ask.
 */
export function closingStep(state: { action: 'hide' | 'close'; open: number }): 'hide' | 'close' | 'ask' {
  if (state.action === 'hide') return 'hide';
  return state.open === 0 ? 'close' : 'ask';
}

/**
 * The order in which open tabs are asked to close: the one on show first. It
 * is the one most likely to hold unsaved work, and if the owner chooses to
 * stay there, no other tab has been closed yet.
 */
export function closingOrder(open: readonly string[], active: string): string[] {
  return open.includes(active) ? [active, ...open.filter((id) => id !== active)] : [...open];
}

/**
 * Asks pages to close one at a time, and finishes only when every one has
 * gone. One at a time, so that when the owner chooses to stay on a page the
 * pages after it have not been touched; and once that choice is made the
 * ballot is over for good, whatever closes later.
 */
export class PageBallot<Page> {
  private readonly waiting: Page[];
  private live = true;

  constructor(
    pages: readonly Page[],
    private readonly ask: (page: Page) => void,
    private readonly done: () => void,
  ) {
    this.waiting = [...pages];
  }

  /** Whether it is still waiting on a page. */
  get active(): boolean {
    return this.live;
  }

  start(): void {
    this.next();
  }

  /** The page being asked has closed. News of any other page is not this ballot's business. */
  gone(page: Page): void {
    if (!this.live || this.waiting[0] !== page) return;
    this.waiting.shift();
    this.next();
  }

  /** The owner chose to stay on a page: nothing more is closed. */
  callOff(): void {
    this.live = false;
  }

  private next(): void {
    if (!this.live) return;
    const page = this.waiting[0];
    if (page === undefined) {
      this.live = false;
      this.done();
      return;
    }
    this.ask(page);
  }
}
