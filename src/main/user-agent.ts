/**
 * Some sites turn away browsers that announce themselves as an embedded app.
 * Electron adds its own name and the program's name to what Chrome sends; this removes both.
 */
export function plainUserAgent(userAgent: string): string {
  return userAgent.replace(/ (?!(?:Mozilla|AppleWebKit|Chrome|Safari)\/)[^\s()/]+\/\S+/g, '');
}
