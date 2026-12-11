import { describe, expect, test } from 'vitest';
import {
  EMPTY_PAGE_PROBE,
  LEAVE,
  USED_FRAME_PROBE,
  UNSAVED_CHANGES_PROBE,
  MAX_POPUPS,
  PageBallot,
  QuitIntent,
  TouchedPages,
  closeAction,
  closingOrder,
  closingStep,
  leaveQuestion,
  mayOpenPopup,
  openGate,
  popupWindowOptions,
  shortcutsReachHub,
  siteMayUse,
} from '../src/main/shell-rules';

describe('closeAction', () => {
  test('on a Mac, closing the window only hides it, so every tab stays as it was', () => {
    expect(closeAction('darwin', false)).toBe('hide');
  });
  test('on a Mac, the window really closes when the app is quitting', () => {
    expect(closeAction('darwin', true)).toBe('close');
  });
  test('elsewhere, closing the window closes it', () => {
    expect(closeAction('win32', false)).toBe('close');
    expect(closeAction('linux', false)).toBe('close');
  });
});

describe('popupWindowOptions', () => {
  test('gives a pop-up an ordinary window whatever the page asked for', () => {
    expect(popupWindowOptions()).toMatchObject({
      frame: true,
      show: true,
      closable: true,
      movable: true,
      resizable: true,
      alwaysOnTop: false,
      transparent: false,
      kiosk: false,
      fullscreen: false,
      skipTaskbar: false,
      opacity: 1,
      titleBarStyle: 'default',
    });
  });
  test('gives it a usable size', () => {
    expect(popupWindowOptions()).toMatchObject({ width: 1100, height: 800 });
  });
});

describe('openGate', () => {
  test('lets the first few through', () => {
    const allow = openGate(3, 10_000);
    expect([allow(0), allow(10), allow(20)]).toEqual([true, true, true]);
  });
  test('refuses more than the limit inside the time span', () => {
    const allow = openGate(3, 10_000);
    allow(0);
    allow(10);
    allow(20);
    expect(allow(30)).toBe(false);
  });
  test('lets them through again once the time span has passed', () => {
    const allow = openGate(3, 10_000);
    allow(0);
    allow(10);
    allow(20);
    expect(allow(10_001)).toBe(true);
  });
  test('does not count the ones it refused', () => {
    const allow = openGate(1, 1000);
    allow(0);
    allow(500);
    allow(900);
    expect(allow(1001)).toBe(true);
  });
});

describe('QuitIntent', () => {
  test('is not quitting to begin with', () => {
    expect(new QuitIntent().active).toBe(false);
  });

  test('is quitting once the app has been asked to quit', () => {
    const intent = new QuitIntent();
    intent.begin();
    expect(intent.active).toBe(true);
  });

  test('forgets a quit that did not go through once the app is in use again', () => {
    const intent = new QuitIntent();
    intent.begin();
    intent.resumed();
    expect(closeAction('darwin', intent.active)).toBe('hide');
  });
});

describe('shortcutsReachHub', () => {
  test('when the hub window is showing and nothing else is in front', () => {
    expect(shortcutsReachHub({ visible: true, minimized: false, otherWindowInFront: false })).toBe(true);
  });

  test('not while a pop-up window is in front', () => {
    expect(shortcutsReachHub({ visible: true, minimized: false, otherWindowInFront: true })).toBe(false);
  });

  test('not while the hub window is hidden, so nothing changes out of sight', () => {
    expect(shortcutsReachHub({ visible: false, minimized: false, otherWindowInFront: false })).toBe(false);
  });

  test('not while the hub window is in the Dock', () => {
    expect(shortcutsReachHub({ visible: true, minimized: true, otherWindowInFront: false })).toBe(false);
  });

  test('not when there is no hub window', () => {
    expect(shortcutsReachHub(undefined)).toBe(false);
  });
});

describe('mayOpenPopup', () => {
  test('lets a page open windows up to the limit', () => {
    expect(mayOpenPopup(0)).toBe(true);
    expect(mayOpenPopup(MAX_POPUPS - 1)).toBe(true);
  });

  test('refuses more once the limit is reached', () => {
    expect(mayOpenPopup(MAX_POPUPS)).toBe(false);
    expect(mayOpenPopup(MAX_POPUPS + 40)).toBe(false);
  });
});

describe('leaveQuestion', () => {
  test('asks before leaving a page with unsaved changes, and staying is the safe default', () => {
    const question = leaveQuestion();
    expect(question.buttons[LEAVE]).toBe('Leave');
    expect(question.buttons[question.defaultId]).toBe('Stay');
    expect(question.buttons[question.cancelId]).toBe('Stay');
  });

  test('names the tab it is asking about, so the owner knows which page has the changes', () => {
    expect(leaveQuestion('Xero').message).toBe('Leave Xero?');
    expect(leaveQuestion().message).toBe('Leave this page?');
  });
});

describe('closingStep', () => {
  test('on a Mac the close button only hides the hub, whatever is open', () => {
    expect(closingStep({ action: 'hide', open: 4 })).toBe('hide');
  });
  test('a real close, or a quit, first asks every open page', () => {
    expect(closingStep({ action: 'close', open: 4 })).toBe('ask');
    expect(closingStep({ action: 'close', open: 1 })).toBe('ask');
  });
  test('goes ahead once no page is left open', () => {
    expect(closingStep({ action: 'close', open: 0 })).toBe('close');
  });
});

describe('PageBallot', () => {
  const setUp = (pages: string[]) => {
    const asked: string[] = [];
    let finished = 0;
    const ballot = new PageBallot<string>(pages, (page) => asked.push(page), () => (finished += 1));
    return { ballot, asked, finished: () => finished };
  };

  test('asks one page at a time, so a page is only closed after the ones before it agreed', () => {
    const { ballot, asked } = setUp(['xero', 'stripe', 'admin']);
    ballot.start();
    expect(asked).toEqual(['xero']);
    ballot.gone('xero');
    expect(asked).toEqual(['xero', 'stripe']);
  });

  test('finishes only when every page has gone', () => {
    const { ballot, finished } = setUp(['xero', 'stripe']);
    ballot.start();
    ballot.gone('xero');
    expect(finished()).toBe(0);
    ballot.gone('stripe');
    expect(finished()).toBe(1);
  });

  test('finishes straight away when nothing is open', () => {
    const { ballot, finished } = setUp([]);
    ballot.start();
    expect(finished()).toBe(1);
  });

  test('never finishes once the owner has chosen to stay on a page', () => {
    const { ballot, asked, finished } = setUp(['xero', 'stripe', 'admin']);
    ballot.start();
    ballot.gone('xero');
    ballot.callOff(); // the owner chose "Stay" on stripe
    ballot.gone('stripe'); // even if that page goes away later by itself
    ballot.gone('admin');
    expect(finished()).toBe(0);
    expect(asked).toEqual(['xero', 'stripe']); // admin was never asked, so it was never closed
  });

  test('takes no notice of a page other than the one it is waiting for', () => {
    const { ballot, asked, finished } = setUp(['xero', 'stripe']);
    ballot.start();
    ballot.gone('stripe'); // not the one being asked
    expect(asked).toEqual(['xero']);
    ballot.gone('xero');
    expect(asked).toEqual(['xero', 'stripe']);
    expect(finished()).toBe(0);
  });

  test('finishes once only', () => {
    const { ballot, finished } = setUp(['xero']);
    ballot.start();
    ballot.gone('xero');
    ballot.gone('xero');
    expect(finished()).toBe(1);
  });

  test('says whether it is still waiting', () => {
    const { ballot } = setUp(['xero']);
    ballot.start();
    expect(ballot.active).toBe(true);
    ballot.gone('xero');
    expect(ballot.active).toBe(false);
    const called = setUp(['xero']);
    called.ballot.start();
    called.ballot.callOff();
    expect(called.ballot.active).toBe(false);
  });
});

describe('closingOrder', () => {
  test('asks the tab on show first, so choosing to stay there closes nothing else', () => {
    expect(closingOrder(['dashboard', 'xero', 'stripe', 'admin'], 'stripe')).toEqual(['stripe', 'dashboard', 'xero', 'admin']);
  });
  test('keeps the order when the tab on show is already first, or is not open', () => {
    expect(closingOrder(['dashboard', 'xero'], 'dashboard')).toEqual(['dashboard', 'xero']);
    expect(closingOrder(['dashboard', 'xero'], 'mail')).toEqual(['dashboard', 'xero']);
  });
  test('has nothing to order when nothing is open', () => {
    expect(closingOrder([], 'dashboard')).toEqual([]);
  });
});

describe('siteMayUse', () => {
  test.each(['clipboard-sanitized-write', 'fullscreen'])('a site may use %s', (permission) => {
    expect(siteMayUse(permission)).toBe(true);
  });

  test.each([
    'notifications',
    'geolocation',
    'media',
    'mediaKeySystem',
    'clipboard-read',
    'local-fonts',
    'window-management',
    'idle-detection',
    'midi',
    'midiSysex',
    'hid',
    'serial',
    'usb',
    'pointerLock',
    'keyboardLock',
    'openExternal',
    'storage-access',
    'top-level-storage-access',
    'fileSystem',
    'display-capture',
    'speaker-selection',
    'unknown',
  ])('a site may not use %s', (permission) => {
    expect(siteMayUse(permission)).toBe(false);
  });

  test('a kind of permission that does not exist yet is refused', () => {
    expect(siteMayUse('something-a-later-browser-adds')).toBe(false);
    expect(siteMayUse('')).toBe(false);
  });
});

describe('openGate with real clock times', () => {
  // The hub hands it the time of day in milliseconds, which is a number in the trillions.
  const NOW = 1_800_000_000_000;

  test('still refuses more than the limit inside the time span', () => {
    const allow = openGate(2, 10_000);
    expect([allow(NOW), allow(NOW + 1), allow(NOW + 2)]).toEqual([true, true, false]);
  });

  test('counts an opening for the whole time span and not a moment longer', () => {
    const allow = openGate(1, 1000);
    allow(NOW);
    expect(allow(NOW + 999)).toBe(false);
    expect(allow(NOW + 1000)).toBe(true);
  });
});

describe('the limits on pop-up windows', () => {
  test('a tab may have eight of them open', () => {
    expect(MAX_POPUPS).toBe(8);
  });

  test('a pop-up can be minimised, and keeps its menu bar out of the way', () => {
    expect(popupWindowOptions()).toMatchObject({ minimizable: true, autoHideMenuBar: true });
  });
});

describe('TouchedPages', () => {
  const page = {};

  test('a page nobody has typed or clicked in has not been touched', () => {
    expect(new TouchedPages().has(page)).toBe(false);
  });

  test.each(['mouseDown', 'rawKeyDown', 'keyDown', 'char', 'touchStart', 'gestureTap', 'pointerDown'])(
    'a %s in a page touches it',
    (kind) => {
      const touched = new TouchedPages();
      touched.input(page, { type: kind, key: kind === 'mouseDown' ? undefined : 'a' });
      expect(touched.has(page)).toBe(true);
    },
  );

  test.each(['mouseMove', 'mouseEnter', 'mouseLeave', 'mouseWheel', 'mouseUp', 'keyUp', 'gestureScrollBegin', 'contextMenu', 'undefined', ''])(
    'only passing over a page, or scrolling it, does not: %s',
    (kind) => {
      const touched = new TouchedPages();
      touched.input(page, { type: kind });
      expect(touched.has(page)).toBe(false);
    },
  );

  test('touching one page says nothing about another', () => {
    const touched = new TouchedPages();
    touched.input(page, { type: 'keyDown', key: 'a' });
    expect(touched.has({})).toBe(false);
  });

  test('a page that loads afresh starts untouched: what was typed went with the old page', () => {
    const touched = new TouchedPages();
    touched.input(page, { type: 'keyDown', key: 'a' });
    touched.loaded(page);
    expect(touched.has(page)).toBe(false);
  });

  test.each(['Meta', 'Control', 'Shift', 'Alt', 'AltGraph', 'CapsLock', 'Fn', 'Escape'])(
    'pressing %s on its own is not typing',
    (key) => {
      const touched = new TouchedPages();
      touched.input(page, { type: 'rawKeyDown', key });
      touched.input(page, { type: 'keyDown', key });
      expect(touched.has(page)).toBe(false);
    },
  );

  test.each([
    ['⌘1, choosing another tab', { key: '1', meta: true }],
    ['⌘R, reloading', { key: 'r', meta: true }],
    ['⌘Q, quitting', { key: 'q', meta: true }],
    ['⌘W, closing the window', { key: 'w', meta: true }],
    ['⌘C, copying', { key: 'c', meta: true }],
    ['⌘A, selecting everything', { key: 'a', meta: true }],
    ['Ctrl+2, choosing another tab off the Mac', { key: '2', control: true }],
  ])('a shortcut is not typing: %s', (_name, keys) => {
    const touched = new TouchedPages();
    touched.input(page, { type: 'rawKeyDown', ...keys });
    expect(touched.has(page)).toBe(false);
  });

  test.each([
    ['⌘V, pasting', { key: 'v', meta: true }],
    ['⌘X, cutting', { key: 'x', meta: true }],
    ['⌘Z, undoing', { key: 'z', meta: true }],
    ['⇧⌘Z, redoing', { key: 'Z', meta: true, shift: true }],
    ['Ctrl+V, pasting off the Mac', { key: 'v', control: true }],
    ['⌘Backspace, deleting a line', { key: 'Backspace', meta: true }],
  ])('a shortcut that changes what is typed is: %s', (_name, keys) => {
    const touched = new TouchedPages();
    touched.input(page, { type: 'rawKeyDown', ...keys });
    expect(touched.has(page)).toBe(true);
  });

  test('a capital letter typed with Shift is typing', () => {
    const touched = new TouchedPages();
    touched.input(page, { type: 'rawKeyDown', key: 'A', shift: true });
    expect(touched.has(page)).toBe(true);
  });

  test('a character made with Option is typing', () => {
    const touched = new TouchedPages();
    touched.input(page, { type: 'char', key: 'é', alt: true });
    expect(touched.has(page)).toBe(true);
  });

  test('a click with ⌘ held still counts', () => {
    const touched = new TouchedPages();
    touched.input(page, { type: 'mouseDown', meta: true });
    expect(touched.has(page)).toBe(true);
  });

  test('the hub can note a page as used when it learns of it some other way', () => {
    const touched = new TouchedPages();
    touched.touch(page);
    expect(touched.has(page)).toBe(true);
  });

  test('it can be touched again after loading afresh', () => {
    const touched = new TouchedPages();
    touched.input(page, { type: 'keyDown', key: 'a' });
    touched.loaded(page);
    touched.input(page, { type: 'mouseDown' });
    expect(touched.has(page)).toBe(true);
  });
});

describe('EMPTY_PAGE_PROBE', () => {
  /** Runs the probe the way a page would, against a stand-in for the page's document. */
  const probe = (document: unknown): unknown => new Function('document', `return ${EMPTY_PAGE_PROBE};`)(document);
  const body = (childElementCount: number, textContent: string): unknown => ({ body: { childElementCount, textContent } });

  test('a window with nothing in it is empty', () => {
    expect(probe(body(0, ''))).toBe(true);
    expect(probe(body(0, ' \n\t'))).toBe(true);
  });
  test('so is one whose page has not even got a body yet', () => {
    expect(probe({ body: null })).toBe(true);
  });
  test('a window something was drawn in is not', () => {
    expect(probe(body(1, ''))).toBe(false);
  });
  test('nor is one with only words in it', () => {
    expect(probe(body(0, 'Loading your report…'))).toBe(false);
  });
  test('a page that cannot be looked at is taken to have something in it, so it is never closed by mistake', () => {
    const awkward = {
      get body(): never {
        throw new Error('no');
      },
    };
    expect(probe(awkward)).toBe(false);
  });
});

describe('USED_FRAME_PROBE', () => {
  /** Runs the probe the way a frame would, given whether the owner has used the frame and whether it would object to closing. */
  const probe = (window: unknown, navigator: unknown, document: unknown): unknown =>
    new Function('window', 'navigator', 'document', `return ${USED_FRAME_PROBE};`)(window, navigator, document);
  const frame = (used: boolean | undefined, objects: boolean): [unknown, unknown, unknown] => {
    const window = {
      dispatchEvent(event: { defaultPrevented: boolean; preventDefault(): void }) {
        if (objects) event.preventDefault();
      },
    };
    const document = {
      createEvent() {
        return {
          defaultPrevented: false,
          returnValue: '',
          initEvent() {},
          preventDefault() {
            this.defaultPrevented = true;
          },
        };
      },
    };
    const navigator = used === undefined ? {} : { userActivation: { hasBeenActive: used } };
    return [window, navigator, document];
  };

  test('a frame the owner has used and that has unsaved changes says so', () => {
    expect(probe(...frame(true, true))).toBe(true);
  });
  test('a frame the owner has never used is not listened to, as a browser would not', () => {
    expect(probe(...frame(false, true))).toBe(false);
  });
  test('a used frame with nothing unsaved has nothing to say', () => {
    expect(probe(...frame(true, false))).toBe(false);
  });
  test('a frame whose browser cannot say whether it was used is not listened to', () => {
    expect(probe(...frame(undefined, true))).toBe(false);
  });
  test('it asks about unsaved changes the same way as the question put to a used page', () => {
    expect(USED_FRAME_PROBE).toContain(UNSAVED_CHANGES_PROBE);
  });
});
