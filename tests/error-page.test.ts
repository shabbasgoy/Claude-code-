import { describe, expect, test } from 'vitest';
import { errorPageUrl, isErrorPage } from '../src/main/error-page';

function decode(url: string): string {
  return decodeURIComponent(url.replace(/^data:text\/html;charset=utf-8,/, ''));
}

describe('errorPageUrl', () => {
  test('names the tab and gives a link to try the address again', () => {
    const html = decode(errorPageUrl('Xero', 'https://go.xero.com/', 'ERR_INTERNET_DISCONNECTED'));
    expect(html).toContain('Xero');
    expect(html).toContain('<a href="https://go.xero.com/">Try again</a>');
    expect(html).toContain('ERR_INTERNET_DISCONNECTED');
  });
  test('cannot be made to run markup hidden in an address', () => {
    const html = decode(errorPageUrl('Xero', 'https://go.xero.com/"><script>alert(1)</script>', 'x<b>'));
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>');
  });
});

describe('isErrorPage', () => {
  test('knows its own page', () => {
    expect(isErrorPage(errorPageUrl('Xero', 'https://go.xero.com/', 'ERR_FAILED'))).toBe(true);
  });
  test('does not take a site for it', () => {
    expect(isErrorPage('https://go.xero.com/')).toBe(false);
    expect(isErrorPage('')).toBe(false);
  });
});
