/** Decides where an address a site wants to open may go. No Electron here, so it can be tested. */

export interface ServiceHosts {
  /** Registered domains this tab's service lives on, e.g. `xero.com`. Subdomains are included. */
  hosts: readonly string[];
}

export type NavigationDecision = 'stay' | 'external' | 'block';
export type PopupDecision = 'window' | 'external' | 'block';

export function hostBelongsTo(host: string, hosts: readonly string[]): boolean {
  const h = host.toLowerCase();
  return hosts.some((d) => h === d || h.endsWith(`.${d}`));
}

type Kind = 'own' | 'other-site' | 'mail' | 'blank' | 'refused';

function classify(service: ServiceHosts, url: string): Kind {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'refused';
  }
  if (parsed.protocol === 'mailto:') return 'mail';
  if (parsed.href === 'about:blank') return 'blank';
  const own = hostBelongsTo(parsed.hostname, service.hosts);
  if (parsed.protocol === 'https:') return own ? 'own' : 'other-site';
  // Plain http is fine for somebody else's site in the normal browser, never for a signed-in tab.
  if (parsed.protocol === 'http:') return own ? 'refused' : 'other-site';
  return 'refused';
}

/** A link or redirect inside a tab. */
export function decideNavigation(service: ServiceHosts, url: string): NavigationDecision {
  switch (classify(service, url)) {
    case 'own':
    case 'blank':
      return 'stay';
    case 'other-site':
    case 'mail':
      return 'external';
    default:
      return 'block';
  }
}

/** A site asking for a new window (reports, PDFs, sign-in windows). */
export function decidePopup(service: ServiceHosts, url: string): PopupDecision {
  switch (classify(service, url)) {
    case 'own':
    case 'blank':
      return 'window';
    case 'other-site':
    case 'mail':
      return 'external';
    default:
      return 'block';
  }
}
