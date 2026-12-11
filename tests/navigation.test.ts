import { describe, expect, test } from 'vitest';
import { decideNavigation, decidePopup, hostBelongsTo, originBelongsTo, signInInstead } from '../src/main/navigation';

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

describe('a document the page made itself (a blob address)', () => {
  const made = 'blob:https://go.xero.com/0c5f8a52-6d0e-4f5c-9d6e-000000000001';
  test('opens in a new window when the service’s own page made it', () => {
    expect(decidePopup(xero, made)).toBe('window');
  });
  test('may be shown in the tab or window itself', () => {
    expect(decideNavigation(xero, made)).toBe('stay');
  });
  test('is refused when another site made it, and is not handed to the normal browser either', () => {
    const theirs = 'blob:https://widgets.example/0c5f8a52-6d0e-4f5c-9d6e-000000000002';
    expect(decidePopup(xero, theirs)).toBe('block');
    expect(decideNavigation(xero, theirs)).toBe('block');
  });
  test('is refused when it was made by a look-alike site', () => {
    expect(decidePopup(xero, 'blob:https://xero.com.evil.example/0c5f8a52')).toBe('block');
    expect(decidePopup(xero, 'blob:https://evilxero.com/0c5f8a52')).toBe('block');
  });
  test('is refused when it was made on an unencrypted page of the service', () => {
    expect(decidePopup(xero, 'blob:http://go.xero.com/0c5f8a52')).toBe('block');
  });
  test('is refused when it says nothing about who made it', () => {
    expect(decidePopup(xero, 'blob:null/0c5f8a52')).toBe('block');
    expect(decidePopup(xero, 'blob:0c5f8a52')).toBe('block');
    expect(decidePopup(xero, 'blob:')).toBe('block');
  });
});

describe('originBelongsTo', () => {
  test('accepts the service’s own pages', () => {
    expect(originBelongsTo(xero, 'https://go.xero.com')).toBe(true);
    expect(originBelongsTo(xero, 'https://xero.com')).toBe(true);
  });
  test('rejects another site', () => {
    expect(originBelongsTo(xero, 'https://widgets.example')).toBe(false);
    expect(originBelongsTo(xero, 'https://xero.com.evil.example')).toBe(false);
  });
  test('rejects an unencrypted page of the service', () => {
    expect(originBelongsTo(xero, 'http://go.xero.com')).toBe(false);
  });
  test('rejects a page that belongs to nobody', () => {
    expect(originBelongsTo(xero, 'null')).toBe(false);
    expect(originBelongsTo(xero, '')).toBe(false);
    expect(originBelongsTo(xero, 'file://')).toBe(false);
  });
});

describe('signInInstead', () => {
  const tab = { signedOut: { awayTo: ['sales.example'], signIn: 'https://accounts.example/sign-in?continue=app' } };

  test('an address on the site\u2019s sales pages is swapped for the sign-in page', () => {
    expect(signInInstead(tab, 'https://sales.example/products/mail/')).toBe('https://accounts.example/sign-in?continue=app');
  });
  test('so is one on a part of them', () => {
    expect(signInInstead(tab, 'https://www.sales.example/')).toBe('https://accounts.example/sign-in?continue=app');
  });
  test('any other address is left alone', () => {
    expect(signInInstead(tab, 'https://elsewhere.example/')).toBeUndefined();
    expect(signInInstead(tab, 'https://notsales.example/')).toBeUndefined();
    expect(signInInstead(tab, 'https://sales.example.elsewhere.example/')).toBeUndefined();
  });
  test('a sales page that is not encrypted is not taken for the site\u2019s own', () => {
    expect(signInInstead(tab, 'http://sales.example/')).toBeUndefined();
  });
  test('something that is not an address is left alone', () => {
    expect(signInInstead(tab, 'not an address')).toBeUndefined();
    expect(signInInstead(tab, '')).toBeUndefined();
  });
  test('a tab with no such detour never has one', () => {
    expect(signInInstead({}, 'https://sales.example/')).toBeUndefined();
  });
});
