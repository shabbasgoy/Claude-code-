import { describe, expect, test } from 'vitest';
import { customerDocument, customerEmail, purchaseOrder, supplierEmail, type CustomerDocument, type Numbered, type PurchaseOrder } from '../src/engine/documents';
import type { Order } from '../src/engine/order';
import { PRACTICE_ORDER, pricesKeptApart, runTestOrder, wrongPaymentFor } from '../src/engine/test-order';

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

describe('pricesKeptApart', () => {
  const order = PRACTICE_ORDER;
  const papers = () => {
    const quote: Numbered<CustomerDocument> = { ...customerDocument('quote', order), number: 'TEST-QU-0001' };
    const invoice: Numbered<CustomerDocument> = { ...customerDocument('invoice', order), number: 'TEST-INV-0001' };
    const po: Numbered<PurchaseOrder> = { ...purchaseOrder(order), number: 'TEST-PO-0001' };
    return { quote, invoice, po };
  };
  const problems = (change: (p: ReturnType<typeof papers>) => void): string[] => {
    const p = papers();
    change(p);
    return pricesKeptApart(order, p.quote, p.invoice, p.po, customerEmail(order, p.invoice), supplierEmail(order, p.po));
  };

  test('finds nothing wrong with documents built from the order', () => {
    expect(problems(() => undefined)).toEqual([]);
  });

  test('notices line amounts on the purchase order worked out from the customer’s prices', () => {
    const found = problems((p) => {
      p.po = { ...p.po, lines: p.po.lines.map((line, index) => ({ ...line, amount: order.lines[index]!.priceIncGst * line.quantity })), subtotalExGst: 8800 };
    });
    expect(found).not.toEqual([]);
  });

  test('notices the customer’s delivery charge added to the purchase order', () => {
    const found = problems((p) => {
      p.po = { ...p.po, lines: [...p.po.lines, { code: '', description: 'Delivery', quantity: 1, unit: order.shippingIncGst, amount: order.shippingIncGst }] };
    });
    expect(found).not.toEqual([]);
  });

  test('notices a purchase order total that is not the supplier’s prices plus GST', () => {
    expect(problems((p) => (p.po = { ...p.po, total: p.invoice.total }))).not.toEqual([]);
  });

  test('notices an invoice priced from the supplier’s list', () => {
    const found = problems((p) => {
      p.invoice = { ...p.invoice, lines: p.invoice.lines.map((line, index) => (order.lines[index] ? { ...line, unit: order.lines[index]!.costExGst } : line)) };
    });
    expect(found).not.toEqual([]);
  });

  test('notices a quote whose total is not the website’s prices', () => {
    expect(problems((p) => (p.quote = { ...p.quote, total: p.po.total }))).not.toEqual([]);
  });

  test('notices a supplier price quoted in the customer’s email', () => {
    const p = papers();
    const toCustomer = customerEmail(order, p.invoice);
    const leaky = { ...toCustomer, body: `${toCustomer.body}\nOur cost: $18.50` };
    expect(pricesKeptApart(order, p.quote, p.invoice, p.po, leaky, supplierEmail(order, p.po))).not.toEqual([]);
  });
});

describe('wrongPaymentFor', () => {
  test('is ten dollars short on an ordinary invoice', () => {
    expect(wrongPaymentFor(10450)).toEqual({ amount: 9450, described: '$10.00 short' });
  });

  test('is never a negative payment, however small the invoice', () => {
    expect(wrongPaymentFor(875)).toEqual({ amount: 437, described: '$4.38 short' });
    expect(wrongPaymentFor(1)).toEqual({ amount: 0, described: '$0.01 short' });
  });

  test('is too much when there is nothing to fall short of', () => {
    expect(wrongPaymentFor(0)).toEqual({ amount: 1000, described: '$10.00 too much' });
  });
});

describe('runTestOrder on a small order', () => {
  const small: Order = {
    ...PRACTICE_ORDER,
    lines: [{ code: '000003', description: 'Example soft shackle', quantity: 1, priceIncGst: 875, costExGst: 410 }],
    shippingIncGst: 0,
  };

  test('passes every step', async () => {
    const result = await runTestOrder(small);
    expect(result.steps.filter((step) => !step.ok)).toEqual([]);
  });

  test('describes the wrong payment as it was, with no negative money', async () => {
    const { steps } = await runTestOrder(small);
    const wrong = steps.find((step) => step.title === 'A payment for the wrong amount is not accepted');
    expect(wrong?.detail).toContain('$4.38 short');
    expect(wrong?.detail).not.toContain('-$');
    expect(wrong?.detail).not.toContain('$10.00');
  });
});
