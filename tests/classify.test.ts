import { describe, expect, test } from 'vitest';
import { classifyMessage, senderAddress } from '../src/main/notify/classify';

const SENDERS = ['orders@shop.example'];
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
  test('ignores a look-alike subject from any other sender', () => {
    expect(
      classifyMessage(mail('Quote request: Jane Example (2 items)', 'orders@shop.example <x@elsewhere.example>'), SENDERS),
    ).toBeNull();
  });
});
