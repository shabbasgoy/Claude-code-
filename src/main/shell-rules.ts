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
 * What to ask when a page that is about to be closed gives no answer at all
 * (it is stuck, or still busy). Closing it without asking could throw away
 * something half-typed, so the owner decides.
 */
export function stuckQuestion(tab?: string) {
  return {
    type: 'question' as const,
    buttons: ['Close it anyway', 'Stay'],
    defaultId: 1,
    cancelId: 1,
    message: tab ? `${tab} is not answering.` : 'This page is not answering.',
    detail: 'Anything typed into it that has not been saved will be lost if it is closed.',
  };
}

/**
 * Run inside a page, this says whether the page would object to being closed, without closing it:
 * it shows the page a made-up "about to close" event and reports whether the page asked to be kept.
 * A page that cannot be shown the event is taken to have nothing unsaved.
 */
export const UNSAVED_CHANGES_PROBE = `(() => {
  try {
    const event = document.createEvent('BeforeUnloadEvent');
    event.initEvent('beforeunload', false, true);
    window.dispatchEvent(event);
    return event.defaultPrevented || (typeof event.returnValue === 'string' && event.returnValue !== '');
  } catch {
    return false;
  }
})()`;

/**
 * Run inside a window a page opened empty, this says whether there is still nothing in it. A window
 * that cannot be looked at is taken to have something in it, so it is never closed by mistake.
 */
export const EMPTY_PAGE_PROBE = `(() => {
  try {
    const body = document.body;
    return body === null || (body.childElementCount === 0 && (body.textContent || '').trim() === '');
  } catch {
    return false;
  }
})()`;

/**
 * Run inside a frame from another site, this says whether the owner has used the frame (the
 * browser's own record of a click, tap or key in it since it loaded) and it would object to being
 * closed. A frame nobody has used is not listened to, as a browser would not listen to it.
 */
export const USED_FRAME_PROBE = `(() => {
  try {
    if (!(navigator.userActivation && navigator.userActivation.hasBeenActive === true)) return false;
  } catch {
    return false;
  }
  return ${UNSAVED_CHANGES_PROBE};
})()`;

/** Something done to a page, as the browser reports it: what kind of thing, which key, and which keys were held. */
export interface PageInput {
  type: string;
  key?: string;
  meta?: boolean;
  control?: boolean;
  shift?: boolean;
  alt?: boolean;
}

/** Clicks and taps count as using a page. Moving over it or scrolling it does not. */
const POINTER_TOUCHES: ReadonlySet<string> = new Set(['mouseDown', 'touchStart', 'gestureTap', 'pointerDown']);
/** Keys count as using a page, apart from the ones below. */
const KEY_TOUCHES: ReadonlySet<string> = new Set(['rawKeyDown', 'keyDown', 'char']);
/** Keys that change nothing in the page by themselves. */
const NOT_TYPING: ReadonlySet<string> = new Set([
  'Meta', 'Control', 'Shift', 'Alt', 'AltGraph', 'CapsLock', 'Fn', 'FnLock', 'Hyper', 'Super', 'OS', 'NumLock', 'ScrollLock', 'Escape',
]);
/**
 * With ⌘ or Ctrl held a key is a shortcut (choosing a tab, reloading, quitting, copying), which also
 * reaches the page on show before the menu acts on it. Only these shortcuts change what is typed.
 */
const EDITING_SHORTCUTS: ReadonlySet<string> = new Set(['v', 'x', 'z', 'y', 'backspace', 'delete']);

function usesPage(input: PageInput): boolean {
  if (POINTER_TOUCHES.has(input.type)) return true;
  if (!KEY_TOUCHES.has(input.type)) return false;
  const key = input.key ?? '';
  if (NOT_TYPING.has(key)) return false;
  if (input.meta || input.control) return EDITING_SHORTCUTS.has(key.toLowerCase());
  return true;
}

/**
 * Remembers which pages the owner has typed or clicked in since they loaded. Only such a page can
 * hold something unsaved, so only such a page is asked before it is closed. Browsers use the same
 * rule: a page nobody has touched cannot stop its window from closing.
 */
export class TouchedPages<Page extends object = object> {
  private readonly touched = new WeakSet<Page>();

  /** Something was done to the page. */
  input(page: Page, input: PageInput): void {
    if (usesPage(input)) this.touched.add(page);
  }

  /** The owner has used the page, as the hub learned some other way (in a frame inside it, say). */
  touch(page: Page): void {
    this.touched.add(page);
  }

  /** The page has loaded afresh: whatever was typed into the old one went with it. */
  loaded(page: Page): void {
    this.touched.delete(page);
  }

  has(page: Page): boolean {
    return this.touched.has(page);
  }
}

/** What a page said when asked whether it may be closed. */
export type PageAnswer = 'agrees' | 'objects' | 'silent';

/**
 * Turns what a page, and the frames inside it, say ("I have unsaved changes": true or false) into
 * what the hub does about it. Unsaved changes anywhere make the page object, and are heard at once.
 * Only the page itself can be "not answering", once `withinMs` has passed. A frame inside it that
 * says nothing (something another site put there, busy or unable to reply) is waited for only
 * `innerGraceMs` after the page has answered and is then taken to have nothing unsaved; it still has
 * its say when the page really closes. A page or frame that cannot be asked at all has already gone,
 * and has nothing to lose.
 */
export function pageAnswer(
  page: Promise<boolean>,
  frames: readonly Promise<boolean>[],
  limits: { withinMs: number; innerGraceMs: number },
): Promise<PageAnswer> {
  return new Promise((resolve) => {
    let done = false;
    let pageAnswered = false;
    let grace: NodeJS.Timeout | undefined;
    const finish = (answer: PageAnswer): void => {
      if (done) return;
      done = true;
      clearTimeout(limit);
      clearTimeout(grace);
      resolve(answer);
    };
    const limit = setTimeout(() => finish(pageAnswered ? 'agrees' : 'silent'), limits.withinMs);
    const heard = [page, ...frames].map((answer) =>
      answer.then(
        (unsaved) => unsaved === true,
        () => false,
      ),
    );
    for (const answer of heard) {
      void answer.then((unsaved) => {
        if (unsaved) finish('objects');
      });
    }
    void heard[0]!.then(() => {
      pageAnswered = true;
      if (!done) grace = setTimeout(() => finish('agrees'), limits.innerGraceMs);
    });
    void Promise.all(heard).then(() => finish('agrees'));
  });
}

/**
 * Finds out whether every open page may be closed, before any of them is.
 * All pages are asked at once; the owner is then asked about each page that
 * objects or says nothing, in the order given. The first "Stay" ends it with
 * nothing closed. `answeredFor` lists the pages the owner agreed to lose.
 */
export async function agreeToClose<Page>(
  pages: readonly Page[],
  probe: (page: Page) => Promise<PageAnswer>,
  mayLeave: (page: Page, answer: 'objects' | 'silent') => boolean,
): Promise<{ agreed: true; answeredFor: Page[] } | { agreed: false }> {
  const answers = await Promise.all(pages.map((page) => probe(page).catch((): PageAnswer => 'agrees')));
  const answeredFor: Page[] = [];
  for (const [index, page] of pages.entries()) {
    const answer = answers[index];
    if (answer !== 'objects' && answer !== 'silent') continue;
    if (!mayLeave(page, answer)) return { agreed: false };
    answeredFor.push(page);
  }
  return { agreed: true, answeredFor };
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
