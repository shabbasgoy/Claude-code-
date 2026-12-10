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
