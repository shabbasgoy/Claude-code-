import { describe, expect, test } from 'vitest';
import { closeAction, openGate, popupWindowOptions } from '../src/main/shell-rules';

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
