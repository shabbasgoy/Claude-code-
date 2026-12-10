// All money is whole cents, so sums never pick up floating-point dust.
// GST in Australia is 10%.

/** The GST inside a price that already includes it. */
export function gstInside(centsIncGst: number): number {
  return Math.round(centsIncGst / 11);
}

/** The GST to add to a price that does not include it. */
export function gstOnTop(centsExGst: number): number {
  return Math.round(centsExGst / 10);
}

export function formatAud(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new Error(`An amount of money must be whole cents, not ${cents}.`);
  const sign = cents < 0 ? '-' : '';
  const whole = Math.floor(Math.abs(cents) / 100);
  const part = String(Math.abs(cents) % 100).padStart(2, '0');
  return `${sign}$${whole.toLocaleString('en-AU')}.${part}`;
}
