import { describe, expect, test } from 'vitest';
import { plainUserAgent } from '../src/main/user-agent';

const CHROME_ON_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

describe('plainUserAgent', () => {
  test('drops the Electron and app-name parts, leaving what Chrome itself sends', () => {
    const electron =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) slingin-equipment-hub/0.1.0 Chrome/140.0.0.0 Electron/38.1.0 Safari/537.36';
    expect(plainUserAgent(electron)).toBe(CHROME_ON_MAC);
  });
  test('drops the app name however it is spelled', () => {
    const electron =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) SlinginEquipmentHUB/0.1.0 Chrome/140.0.0.0 Electron/38.1.0 Safari/537.36';
    expect(plainUserAgent(electron)).toBe(CHROME_ON_MAC);
  });
  test('leaves an ordinary Chrome user agent as it is', () => {
    expect(plainUserAgent(CHROME_ON_MAC)).toBe(CHROME_ON_MAC);
  });
  test('keeps the system part of a Windows user agent', () => {
    const electron =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) app/1.0 Chrome/140.0.0.0 Electron/38.1.0 Safari/537.36';
    expect(plainUserAgent(electron)).toBe(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
    );
  });
});
