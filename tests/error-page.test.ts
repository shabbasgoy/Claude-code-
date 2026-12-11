import { describe, expect, test } from 'vitest';
import { backFrom, callsForErrorPage, callsForStoppedPage, errorPageUrl, isErrorPage, retryPlace, stalePages } from '../src/main/error-page';

function decode(url: string): string {
  return decodeURIComponent(url.replace(/^data:text\/html;charset=utf-8,/, ''));
}

const FIRST = 'https://go.xero.com/';
const failed = (address: string): string => errorPageUrl('Xero', address, 'ERR_FAILED', FIRST);

describe('errorPageUrl', () => {
  test('names the tab and gives a link to try the address again', () => {
    const html = decode(errorPageUrl('Xero', 'https://go.xero.com/', 'ERR_INTERNET_DISCONNECTED', FIRST));
    expect(html).toContain('Xero');
    expect(html).toContain('<a href="https://go.xero.com/">Try again</a>');
    expect(html).toContain('ERR_INTERNET_DISCONNECTED');
  });
  test('is a page in its own right, which the browser reads as UTF-8', () => {
    expect(failed('https://go.xero.com/').startsWith('data:text/html;charset=utf-8,')).toBe(true);
  });
  test('writes quotation marks in an address as text', () => {
    const html = decode(failed('https://go.xero.com/?q=\'a\'&r="b"'));
    expect(html).toContain('<a href="https://go.xero.com/?q=&#39;a&#39;&amp;r=&quot;b&quot;">Try again</a>');
  });
  test('cannot be made to run markup hidden in an address', () => {
    const html = decode(errorPageUrl('Xero', 'https://go.xero.com/"><script>alert(1)</script>', 'x<b>', FIRST));
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>');
  });
});

describe('errorPageUrl with an address too long to carry', () => {
  // Chromium refuses any address over two million characters, and "&" grows ninefold inside the page's own address.
  const tooLong = `https://go.xero.com/broken?${'&'.repeat(240_000)}`;
  test('stays far inside the length a page address may have', () => {
    expect(failed(tooLong).length).toBeLessThan(10_000);
  });
  test('offers the tab’s first page to try instead', () => {
    const html = decode(errorPageUrl('Xero', tooLong, 'ERR_FAILED', 'https://go.xero.com/start'));
    expect(html).toContain('<a href="https://go.xero.com/start">Try again</a>');
  });
  test('still carries a long but ordinary address in full', () => {
    const long = `https://go.xero.com/report?${'a=1&'.repeat(2_000)}`;
    expect(decode(failed(long))).toContain(`<a href="${long.replace(/&/g, '&amp;')}">Try again</a>`);
    expect(failed(long).length).toBeLessThan(200_000);
  });
});

describe('callsForErrorPage', () => {
  test('a page that failed to load is replaced', () => {
    expect(callsForErrorPage(-106, true, 'https://go.xero.com/')).toBe(true);
  });
  test('a frame inside the page is the page’s own business', () => {
    expect(callsForErrorPage(-106, false, 'https://go.xero.com/')).toBe(false);
  });
  test('a load the page itself replaced is not a failure', () => {
    expect(callsForErrorPage(-3, true, 'https://go.xero.com/')).toBe(false);
  });
  test('the error page’s own failure is never answered with another error page', () => {
    expect(callsForErrorPage(-300, true, failed('https://go.xero.com/'))).toBe(false);
  });
});

describe('backFrom', () => {
  const A = 'https://go.xero.com/a';
  const B = 'https://go.xero.com/b';
  const GONE = 'https://go.xero.com/gone';
  const OOPS = failed(GONE);
  test('from an ordinary page, the page before it', () => {
    expect(backFrom([A, B], 1)).toBe(0);
  });
  test('from the first page, nowhere', () => {
    expect(backFrom([A, B], 0)).toBe(-1);
  });
  test('from the error page, the page before the address that failed', () => {
    expect(backFrom([A, B, GONE, OOPS], 3)).toBe(1);
  });
  test('nowhere, when the address that failed was the first', () => {
    expect(backFrom([GONE, OOPS], 1)).toBe(-1);
  });
  test('passes over an older failure on the way', () => {
    expect(backFrom([A, GONE, OOPS, GONE, OOPS], 4)).toBe(0);
    expect(backFrom([A, GONE, OOPS, B], 3)).toBe(0);
  });
  test('nowhere, when there is nothing but failures behind', () => {
    expect(backFrom([GONE, OOPS, GONE, OOPS], 3)).toBe(-1);
  });
  test('nowhere for a history it cannot make sense of', () => {
    expect(backFrom([], 0)).toBe(-1);
    expect(backFrom([A], 5)).toBe(-1);
  });
});

describe('retryPlace', () => {
  const A = 'https://go.xero.com/a';
  const GONE = 'https://go.xero.com/gone';
  const OOPS = failed(GONE);
  test('the failed address just beneath its error page', () => {
    expect(retryPlace([A, GONE, OOPS], 2, GONE)).toBe(1);
  });
  test('the failed address beneath, even when it was the tab’s very first page', () => {
    expect(retryPlace([GONE, OOPS], 1, GONE)).toBe(0);
  });
  test('nowhere when the page beneath is some other address', () => {
    expect(retryPlace([A, OOPS], 1, GONE)).toBe(-1);
  });
  test('nowhere when the error page is the only page there is', () => {
    expect(retryPlace([OOPS], 0, GONE)).toBe(-1);
  });
  test('nowhere when the page on show is not an error page', () => {
    expect(retryPlace([GONE, A], 1, GONE)).toBe(-1);
  });
});

describe('stalePages', () => {
  const A = 'https://go.xero.com/a';
  const GONE = 'https://go.xero.com/gone';
  const OOPS = failed(GONE);
  test('finds the error pages left behind, last first, so they can be removed in that order', () => {
    expect(stalePages([A, OOPS, GONE, OOPS], 2)).toEqual([3, 1]);
  });
  test('never the page on show', () => {
    expect(stalePages([A, GONE, OOPS], 2)).toEqual([]);
  });
  test('nothing when there are none', () => {
    expect(stalePages([A, GONE], 1)).toEqual([]);
  });
  test('also the empty page a tab out of sight was left on, once its site has loaded over it', () => {
    expect(stalePages(['about:blank', A], 1)).toEqual([0]);
    expect(stalePages(['about:blank', OOPS, GONE], 2)).toEqual([1, 0]);
  });
  test('but not an empty page on show', () => {
    expect(stalePages([A, 'about:blank'], 1)).toEqual([]);
  });
});

describe('isErrorPage', () => {
  test('knows its own page', () => {
    expect(isErrorPage(errorPageUrl('Xero', 'https://go.xero.com/', 'ERR_FAILED', FIRST))).toBe(true);
  });
  test('does not take a site for it', () => {
    expect(isErrorPage('https://go.xero.com/')).toBe(false);
    expect(isErrorPage('')).toBe(false);
  });
});

describe('a history that begins with an error page', () => {
  const A = 'https://go.xero.com/a';
  const GONE = 'https://go.xero.com/gone';
  const OOPS = failed(GONE);

  test('Back never lands on it', () => {
    expect(backFrom([OOPS, A], 1)).toBe(-1);
  });

  test('it is found for removal like any other left behind', () => {
    expect(stalePages([OOPS, A, GONE, OOPS], 1)).toEqual([3, 0]);
  });
});

describe('the longest address the error page will carry', () => {
  const START = 'https://go.xero.com/';
  const address = (length: number): string => START + 'a'.repeat(length - START.length);

  test('an address of exactly 20,000 characters is still offered to try again', () => {
    expect(address(20_000)).toHaveLength(20_000);
    expect(decode(failed(address(20_000)))).toContain('<a href="' + address(20_000) + '">Try again</a>');
  });

  test('one character more, and the tab’s first page is offered instead', () => {
    const html = decode(failed(address(20_001)));
    expect(html).toContain('<a href="' + FIRST + '">Try again</a>');
    expect(html).not.toContain(address(20_001));
  });
});

describe('the page shown for a tab that stopped working', () => {
  const stopped = decode(errorPageUrl('Website', 'https://slingin.com.au/cart', 'crashed', 'https://slingin.com.au/', 'stopped'));

  test('says that it stopped, not that it could not be reached', () => {
    expect(stopped).toContain('<h1>Website stopped working</h1>');
    expect(stopped).not.toContain('could not be loaded');
    expect(stopped).not.toContain('internet connection');
  });

  test('says that what was typed and not saved is gone', () => {
    expect(stopped).toContain('Anything typed into it that had not been saved is lost.');
  });

  test('offers the page it was on to load again', () => {
    expect(stopped).toContain('<a href="https://slingin.com.au/cart">Load it again</a>');
  });

  test('is still one of the hub’s own pages', () => {
    expect(isErrorPage(errorPageUrl('Website', 'https://slingin.com.au/cart', 'crashed', 'https://slingin.com.au/', 'stopped'))).toBe(true);
  });
});

describe('callsForStoppedPage', () => {
  const SITE = 'https://slingin.com.au/cart';

  test.each(['crashed', 'oom', 'killed', 'abnormal-exit', 'launch-failed', 'integrity-failure'])(
    'a page that ended with "%s" is replaced by the page that says so',
    (reason) => {
      expect(callsForStoppedPage(reason, SITE)).toBe(true);
    },
  );

  test('a page that ended in the ordinary way is not', () => {
    expect(callsForStoppedPage('clean-exit', SITE)).toBe(false);
  });

  test('nor is the hub’s own page, which would only go round for ever', () => {
    expect(callsForStoppedPage('crashed', failed(SITE))).toBe(false);
  });

  test('nor is a page that had not got as far as an address', () => {
    expect(callsForStoppedPage('crashed', '')).toBe(false);
  });
});
