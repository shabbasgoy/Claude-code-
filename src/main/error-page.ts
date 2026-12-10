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

export function errorPageUrl(tabLabel: string, failedUrl: string, reason: string): string {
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
  <h1>${escapeHtml(tabLabel)} could not be loaded</h1>
  <p>Check the internet connection, then try again.</p>
  <p><a href="${escapeHtml(failedUrl)}">Try again</a></p>
  <code>${escapeHtml(reason)}</code>
</main>`;
  return `${PREFIX}${encodeURIComponent(html)}`;
}
