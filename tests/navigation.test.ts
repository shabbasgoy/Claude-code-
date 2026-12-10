import { describe, expect, test } from 'vitest';
import { decideNavigation, decidePopup, hostBelongsTo } from '../src/main/navigation';

const xero = { hosts: ['xero.com'] };

describe('hostBelongsTo', () => {
  test('accepts the service host itself', () => {
    expect(hostBelongsTo('xero.com', ['xero.com'])).toBe(true);
  });
  test('accepts a subdomain of the service host', () => {
    expect(hostBelongsTo('go.xero.com', ['xero.com'])).toBe(true);
  });
  test('rejects a host that only ends with the same letters', () => {
    expect(hostBelongsTo('evilxero.com', ['xero.com'])).toBe(false);
  });
  test('rejects a host that only starts with the service host', () => {
    expect(hostBelongsTo('xero.com.evil.example', ['xero.com'])).toBe(false);
  });
  test('ignores letter case', () => {
    expect(hostBelongsTo('Login.Xero.COM', ['xero.com'])).toBe(true);
  });
});

describe('decideNavigation', () => {
  test('keeps a page of the same service in the tab', () => {
    expect(decideNavigation(xero, 'https://login.xero.com/identity/user/login')).toBe('stay');
  });
  test('sends a page of another site to the normal browser', () => {
    expect(decideNavigation(xero, 'https://example.com/help')).toBe('external');
  });
  test('sends a mailto link out, so the mail program opens', () => {
    expect(decideNavigation(xero, 'mailto:someone@example.com')).toBe('external');
  });
  test('refuses an unencrypted page of the same service', () => {
    expect(decideNavigation(xero, 'http://go.xero.com/')).toBe('block');
  });
  test('refuses a file address', () => {
    expect(decideNavigation(xero, 'file:///etc/passwd')).toBe('block');
  });
  test('refuses a script address', () => {
    expect(decideNavigation(xero, 'javascript:alert(1)')).toBe('block');
  });
  test('refuses text that is not an address', () => {
    expect(decideNavigation(xero, 'not a url')).toBe('block');
  });
  test('lets a blank page load, as sites open one before filling a new window', () => {
    expect(decideNavigation(xero, 'about:blank')).toBe('stay');
  });
});

describe('decidePopup', () => {
  test('opens a new window for a page of the same service', () => {
    expect(decidePopup(xero, 'https://go.xero.com/report.pdf')).toBe('window');
  });
  test('sends a new window for another site to the normal browser', () => {
    expect(decidePopup(xero, 'https://example.com/')).toBe('external');
  });
  test('refuses a new window for a script address', () => {
    expect(decidePopup(xero, 'javascript:alert(1)')).toBe('block');
  });
});
