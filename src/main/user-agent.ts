/**
 * Some sites turn away browsers that announce themselves as an embedded app.
 * Electron adds its own name and the program's name to what Chrome sends; this removes both.
 */
export function plainUserAgent(userAgent: string): string {
  return userAgent.replace(/ (?!(?:Mozilla|AppleWebKit|Chrome|Safari)\/)[^\s()/]+\/\S+/g, '');
}

/**
 * What a tab tells its site it is, given what Electron would say by itself. A tab that says what it
 * really is sends that untouched; any other sends what Chrome itself sends.
 */
export function agentFor(identity: 'plain' | 'own' | undefined, electronsOwn: string): string {
  return identity === 'own' ? electronsOwn : plainUserAgent(electronsOwn);
}
