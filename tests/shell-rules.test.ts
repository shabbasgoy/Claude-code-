import { describe, expect, test } from 'vitest';
import {
  LEAVE,
  MAX_POPUPS,
  QuitIntent,
  closeAction,
  leaveQuestion,
  mayOpenPopup,
  openGate,
  popupWindowOptions,
  shortcutsReachHub,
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
});
