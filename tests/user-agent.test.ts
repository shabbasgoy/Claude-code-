import { describe, expect, test } from 'vitest';
import { agentFor, plainUserAgent } from '../src/main/user-agent';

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

describe('agentFor', () => {
  const ELECTRONS_OWN =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) slingin-equipment-hub/0.2.0 Chrome/156.0.0.0 Electron/45.7.0 Safari/537.36';
  const AS_CHROME =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';

  test("a tab that says what it really is sends Electron's own words, untouched", () => {
    expect(agentFor('own', ELECTRONS_OWN)).toBe(ELECTRONS_OWN);
  });
  test('a plain tab sends what Chrome itself sends', () => {
    expect(agentFor('plain', ELECTRONS_OWN)).toBe(AS_CHROME);
  });
  test('a tab that does not say is plain', () => {
    expect(agentFor(undefined, ELECTRONS_OWN)).toBe(AS_CHROME);
  });
});
