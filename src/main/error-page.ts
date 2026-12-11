/** A small page shown in a tab whose site could not be loaded. */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PREFIX = 'data:text/html;charset=utf-8,';

/** Whether an address is the "could not be loaded" page made below. */
export function isErrorPage(url: string): boolean {
  return url.startsWith(PREFIX);
}

/** Whether a failed load should be replaced by the "could not be loaded" page. */
export function callsForErrorPage(code: number, isMainFrame: boolean, url: string): boolean {
  // -3 is a load the page itself replaced, not a failure. And should the error page ever fail to
  // load, answering that with another error page would go round for ever.
  return isMainFrame && code !== -3 && !isErrorPage(url);
}

/**
 * Which page Back should show, as a place in the tab's history, or -1 when there is none.
 * A failed address and the "could not be loaded" page above it count as one page: stepping back
 * onto the failed address would only load it again and bring the same page straight back.
 */
export function backFrom(history: readonly string[], showing: number): number {
  const here = history[showing];
  if (here === undefined) return -1;
  let at = isErrorPage(here) ? showing - 2 : showing - 1;
  while (at >= 0 && isErrorPage(history[at] ?? '')) at -= 2;
  return at < 0 ? -1 : at;
}

/**
 * Where to try a failed address again without adding to the history: its own place, just beneath
 * the error page on show. -1 when it is not there, and the address has to be loaded afresh.
 */
export function retryPlace(history: readonly string[], showing: number, failedUrl: string): number {
  const here = history[showing];
  if (here === undefined || !isErrorPage(here) || showing < 1) return -1;
  return history[showing - 1] === failedUrl ? showing - 1 : -1;
}

/**
 * The pages left in a tab's history that are only in the way of Back and Forward, other than the one
 * on show: "could not be loaded" pages, and the empty page a tab out of sight waits on when its site
 * sent it elsewhere. Their places, last first.
 */
export function stalePages(history: readonly string[], showing: number): number[] {
  const places: number[] = [];
  for (let at = history.length - 1; at >= 0; at -= 1) {
    const url = history[at] ?? '';
    if (at !== showing && (isErrorPage(url) || url === 'about:blank')) places.push(at);
  }
  return places;
}

/** The longest failed address the page will carry in its "Try again" link. A page's own address may not pass two million characters, and punctuation grows up to ninefold inside it. */
const LONGEST_RETRY_ADDRESS = 20_000;

/**
 * Whether a page whose own program has ended should be replaced by the page that says it stopped.
 * `reason` is the computer's word for how it ended; "clean-exit" is a page closing in the ordinary way.
 */
export function callsForStoppedPage(reason: string, url: string): boolean {
  // Should the hub's own page be the one that stopped, answering with another would go round for ever.
  return reason !== 'clean-exit' && url !== '' && !isErrorPage(url);
}

/** What the page in place of a failed one says, by what went wrong. */
const WORDING = {
  unreachable: { heading: 'could not be loaded', advice: 'Check the internet connection, then try again.', retry: 'Try again' },
  stopped: {
    heading: 'stopped working',
    advice: 'The page ran into a problem and had to stop. Anything typed into it that had not been saved is lost.',
    retry: 'Load it again',
  },
} as const;

/**
 * The page shown in place of one that failed: one that could not be reached, or one that stopped working.
 * Its link leads to the failed address, or to the tab's first page when that address is too long to carry.
 */
export function errorPageUrl(
  tabLabel: string,
  failedUrl: string,
  reason: string,
  firstPage: string,
  what: keyof typeof WORDING = 'unreachable',
): string {
  const words = WORDING[what];
  const retry = failedUrl.length <= LONGEST_RETRY_ADDRESS ? failedUrl : firstPage;
  const html = `<!doctype html><meta charset="utf-8"><title>${escapeHtml(tabLabel)}</title>
<style>
  body{font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:#f4f4f2;color:#1c1e22;
       display:grid;place-items:center;height:100vh;margin:0}
  main{max-width:30rem;padding:2rem}
  h1{font-size:1.25rem;margin:0 0 .5rem}
  p{margin:0 0 1rem;color:#4a4f57}
  a{display:inline-block;padding:.5rem 1rem;border-radius:6px;background:#1c1e22;color:#fff;text-decoration:none}
  code{font-size:.8rem;color:#6b7078}
</style>
<main>
  <h1>${escapeHtml(tabLabel)} ${words.heading}</h1>
  <p>${words.advice}</p>
  <p><a href="${escapeHtml(retry)}">${words.retry}</a></p>
  <code>${escapeHtml(reason)}</code>
</main>`;
  return `${PREFIX}${encodeURIComponent(html)}`;
}
