import { describe, expect, test } from 'vitest';
import { allSenders, classifyMessage, senderAddress, sendersFrom } from '../src/main/notify/classify';

const SENDERS = {
  website: ['orders@shop.example'],
  stripe: ['notifications@payments.example'],
  xero: ['messaging-service@books.example'],
};
const mail = (subject: string, from = "Website Orders <orders@shop.example>") => ({
  id: 41,
  from,
  subject,
  received: '2026-12-01T10:03:48Z',
  read: false,
});

describe('senderAddress', () => {
  test('takes the address from inside the angle brackets', () => {
    expect(senderAddress('Jane Example <Jane@Example.com>')).toBe('jane@example.com');
  });
  test('accepts a bare address', () => {
    expect(senderAddress('orders@shop.example')).toBe('orders@shop.example');
  });
  test('is not fooled by an address written in the display name', () => {
    expect(senderAddress('orders@shop.example <someone@elsewhere.example>')).toBe('someone@elsewhere.example');
  });
  test('gives nothing for text with no address', () => {
    expect(senderAddress('Undisclosed sender')).toBeNull();
  });
  test('takes an address with a long display name in front of it', () => {
    expect(senderAddress(`${'Jane Example and Sons '.repeat(20)}<jane@example.com>`)).toBe('jane@example.com');
  });
  // Before the fix each of these took seconds, with the hub frozen for as long.
  test('turns away a bracketed sender made of thousands of @ signs at once', () => {
    const started = performance.now();
    expect(senderAddress(`<${'a@'.repeat(80_000)}`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(250);
  });
  test('turns away a bare sender made of thousands of @ signs at once', () => {
    const started = performance.now();
    expect(senderAddress(`${'a@'.repeat(80_000)} x`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(250);
  });
});

describe('classifyMessage', () => {
  test('reads a quote request with its customer and item count', () => {
    expect(classifyMessage(mail('Quote request: Jane Example (2 items)'), SENDERS)).toEqual({
      key: 'mail:41:2026-12-01T10:03:48Z',
      kind: 'quote',
      mailId: 41,
      customer: 'Jane Example',
      itemCount: 2,
      receivedAt: '2026-12-01T10:03:48Z',
    });
  });
  test('reads a quote request for a single item', () => {
    expect(classifyMessage(mail('Quote request: John Sample (1 item)'), SENDERS)).toMatchObject({
      kind: 'quote',
      customer: 'John Sample',
      itemCount: 1,
    });
  });
  test('reads a paid order with its number, total and customer', () => {
    expect(
      classifyMessage(mail('NEW ORDER SL-1000 — $1,110.00 — Jane Example - Example Pty Ltd'), SENDERS),
    ).toEqual({
      key: 'mail:41:2026-12-01T10:03:48Z',
      kind: 'order',
      mailId: 41,
      orderNumber: 'SL-1000',
      total: '$1,110.00',
      customer: 'Jane Example - Example Pty Ltd',
      receivedAt: '2026-12-01T10:03:48Z',
    });
  });
  test('reads an order whose mail program turned the long dashes into hyphens', () => {
    expect(classifyMessage(mail('NEW ORDER SL-1001 - $55.00 - John Sample'), SENDERS)).toMatchObject({
      kind: 'order',
      orderNumber: 'SL-1001',
      total: '$55.00',
      customer: 'John Sample',
    });
  });
  test('ignores a reply or forward of a website email', () => {
    expect(classifyMessage(mail('Re: Quote request: Jane Example (2 items)'), SENDERS)).toBeNull();
  });
  test('ignores other mail from the website address', () => {
    expect(classifyMessage(mail('Your weekly summary'), SENDERS)).toBeNull();
  });
  test('reads a payment notice from the payments service', () => {
    expect(
      classifyMessage(
        mail('Payment of A$1,110.00 from Jane Example for Example Trading Pty Ltd', 'Payments <notifications@payments.example>'),
        SENDERS,
      ),
    ).toEqual({
      key: 'mail:41:2026-12-01T10:03:48Z',
      kind: 'payment',
      mailId: 41,
      amount: 'A$1,110.00',
      customer: 'Jane Example',
      receivedAt: '2026-12-01T10:03:48Z',
    });
  });
  test('keeps the whole customer name when it has the word "for" in it', () => {
    expect(
      classifyMessage(
        mail('Payment of $55.00 from Cranes for Hire for Example Trading Pty Ltd', 'notifications@payments.example'),
        SENDERS,
      ),
    ).toMatchObject({ kind: 'payment', amount: '$55.00', customer: 'Cranes for Hire' });
  });
  test('ignores other mail from the payments service', () => {
    expect(classifyMessage(mail('Your verification link', 'notifications@payments.example'), SENDERS)).toBeNull();
  });
  test('reads a notice that the accounts service could not deliver an email', () => {
    expect(
      classifyMessage(
        mail('Xero message delivery failure notification', 'Xero Message Service <messaging-service@books.example>'),
        SENDERS,
      ),
    ).toEqual({
      key: 'mail:41:2026-12-01T10:03:48Z',
      kind: 'xero-alert',
      mailId: 41,
      receivedAt: '2026-12-01T10:03:48Z',
    });
  });
  test('ignores the copies of invoices and purchase orders the accounts service sends out', () => {
    expect(
      classifyMessage(
        mail('Invoice #INV-0001 from Example Trading Pty Ltd is due', 'Jane Owner <messaging-service@books.example>'),
        SENDERS,
      ),
    ).toBeNull();
  });
  test('does not take a payment subject from the website address for a payment', () => {
    expect(classifyMessage(mail('Payment of $55.00 from Jane Example for Example Trading Pty Ltd'), SENDERS)).toBeNull();
  });
  test('ignores a look-alike subject from any other sender', () => {
    expect(
      classifyMessage(mail('Quote request: Jane Example (2 items)', 'orders@shop.example <x@elsewhere.example>'), SENDERS),
    ).toBeNull();
  });
  test('reads a name written with doubled spaces as if with single ones', () => {
    expect(classifyMessage(mail('Quote request:  Jane   Example  (2  items)'), SENDERS)).toMatchObject({
      kind: 'quote',
      customer: 'Jane Example',
      itemCount: 2,
    });
  });
});

// A sender's address can be forged, so anyone can put any subject in front of the hub. The hub reads
// subjects while it is doing everything else, so a subject that is slow to read freezes the window,
// again on every look. Before the fix these took from a third of a second to minutes.
describe('classifyMessage, given a subject made to be slow to read', () => {
  const PAYMENTS = 'Payments <notifications@payments.example>';
  const timed = (subject: string, from?: string) => {
    const started = performance.now();
    const item = classifyMessage(mail(subject, from), SENDERS);
    return { item, ms: performance.now() - started };
  };

  test('a quote request with thousands of spaces and no item count is turned away at once', () => {
    const { item, ms } = timed(`Quote request:${' '.repeat(2_500)}x`);
    expect(item).toBeNull();
    expect(ms).toBeLessThan(250);
  });
  test('an order whose customer name has long runs of spaces is read at once', () => {
    const { item, ms } = timed(`NEW ORDER SL-1000 — $110.00 — a${' '.repeat(30_000)}b${' '.repeat(30_000)}c`);
    expect(item).toMatchObject({ kind: 'order', customer: 'a b c' });
    expect(ms).toBeLessThan(250);
  });
  test('a payment notice with a long run of spaces and no "for" is turned away at once', () => {
    const { item, ms } = timed(`Payment of $55.00 from a${' '.repeat(30_000)}b`, PAYMENTS);
    expect(item).toBeNull();
    expect(ms).toBeLessThan(250);
  });
  test('a very long subject of the right shape is still read at once', () => {
    const name = 'Jane Example '.repeat(20_000).trim();
    const { item, ms } = timed(`Quote request: ${name} (2 items)`);
    expect(item).toMatchObject({ kind: 'quote', customer: name, itemCount: 2 });
    expect(ms).toBeLessThan(250);
  });
});

describe('allSenders', () => {
  test('lists every address worth asking the mail program about, once each', () => {
    expect(allSenders({ website: ['a@shop.example', 'B@shop.example'], stripe: ['b@shop.example'], xero: ['c@books.example'] })).toEqual([
      'a@shop.example',
      'b@shop.example',
      'c@books.example',
    ]);
  });
});

describe('sendersFrom', () => {
  test('uses the website’s orders mailbox and the services’ own addresses unless told otherwise', () => {
    expect(sendersFrom({}, 'shop.example')).toEqual({
      website: ['orders@shop.example'],
      stripe: ['notifications@stripe.com'],
      xero: ['messaging-service@post.xero.com'],
    });
  });
  test('takes other addresses from the settings, comma-separated', () => {
    expect(
      sendersFrom(
        {
          SLINGIN_HUB_WEBSITE_SENDERS: 'a@shop.example, b@shop.example',
          SLINGIN_HUB_STRIPE_SENDERS: 'pay@payments.example',
          SLINGIN_HUB_XERO_SENDERS: 'books@books.example',
        },
        'shop.example',
      ),
    ).toEqual({
      website: ['a@shop.example', 'b@shop.example'],
      stripe: ['pay@payments.example'],
      xero: ['books@books.example'],
    });
  });
  test('watches nothing for the website when it has no address to go on', () => {
    expect(sendersFrom({}, undefined).website).toEqual([]);
  });
});
