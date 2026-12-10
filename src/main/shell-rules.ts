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
export function leaveQuestion() {
  return {
    type: 'question' as const,
    buttons: ['Leave', 'Stay'],
    defaultId: 1,
    cancelId: 1,
    message: 'Leave this page?',
    detail: 'The page says it has changes that have not been saved.',
  };
}
