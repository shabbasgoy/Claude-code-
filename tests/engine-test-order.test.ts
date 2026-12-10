import { describe, expect, test } from 'vitest';
import { runTestOrder } from '../src/engine/test-order';

describe('runTestOrder', () => {
  test('passes every step', async () => {
    const result = await runTestOrder();
    expect(result.steps.filter((step) => !step.ok)).toEqual([]);
    expect(result.ok).toBe(true);
  });

  test('walks the order from the quote request to the supplier, in order', async () => {
    const { steps } = await runTestOrder();
    expect(steps.filter((step) => !step.check).map((step) => step.title)).toEqual([
      'Quote request received from the website',
      'Quote TEST-QU-0001 prepared',
      'Invoice TEST-INV-0001 made and emailed to the customer',
      'Payment confirmed',
      'Purchase order TEST-PO-0001 made and emailed to the supplier',
    ]);
  });

  test('proves the rules by trying to break them', async () => {
    const { steps } = await runTestOrder();
    expect(steps.filter((step) => step.check).map((step) => step.title)).toEqual([
      'Purchase order held back before the invoice',
      'Order waits while the invoice is unpaid',
      'Purchase order held back until the payment is confirmed',
      'A payment for the wrong amount is not accepted',
      'Nothing is sent twice',
      'Two requests at the same moment send one document',
      'Each side only sees its own prices',
    ]);
  });

  test('says which program each step belongs to', async () => {
    const { steps } = await runTestOrder();
    expect(steps.filter((step) => !step.check).map((step) => step.where)).toEqual(['Website', 'Xero', 'Xero and email', 'Stripe', 'Xero and email']);
  });

  test('shows the three documents with their totals', async () => {
    const { documents } = await runTestOrder();
    expect(documents.map((doc) => [doc.title, doc.number])).toEqual([
      ['Quote', 'TEST-QU-0001'],
      ['Invoice', 'TEST-INV-0001'],
      ['Purchase order', 'TEST-PO-0001'],
    ]);
    expect(documents[1]?.totals.at(-1)).toEqual({ label: 'Total to pay', value: '$104.50' });
    expect(documents[2]?.totals).toEqual([
      { label: 'Subtotal', value: '$48.20' },
      { label: 'GST', value: '$4.82' },
      { label: 'Total', value: '$53.02' },
    ]);
  });

  test('addresses the purchase order to the supplier for delivery to the customer', async () => {
    const po = (await runTestOrder()).documents[2];
    expect(po?.to).toBe('Practice Supplier Pty Ltd');
    expect(po?.deliverTo).toContain('1 Example Street');
  });

  test('shows the email to the customer and the email to the supplier', async () => {
    const { emails } = await runTestOrder();
    expect(emails.map((email) => [email.label, email.to])).toEqual([
      ['Email to the customer', 'jane@customer.example'],
      ['Email to the supplier', 'orders@supplier.example'],
    ]);
  });

  test('uses only made-up people and addresses', async () => {
    const text = JSON.stringify(await runTestOrder());
    for (const address of text.match(/[\w.+-]+@[\w.-]+/g) ?? []) expect(address).toMatch(/\.example$/);
  });

  test('says who the practice customer is and what they paid, for the practice notifications', async () => {
    expect(await runTestOrder()).toMatchObject({ customer: 'Jane Example', itemCount: 2, paid: '$104.50' });
  });

  test('gives the same result every time it is run', async () => {
    expect(await runTestOrder()).toEqual(await runTestOrder());
  });
});
