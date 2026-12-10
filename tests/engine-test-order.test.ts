import { describe, expect, test } from 'vitest';
import {
  customerDocument,
  customerEmail,
  purchaseOrder,
  supplierEmail,
  type CustomerDocument,
  type DocumentLine,
  type Numbered,
  type PurchaseOrder,
} from '../src/engine/documents';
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
  /** The first line of a document with one figure changed. */
  const firstLine = <D extends { lines: DocumentLine[] }>(document: D, change: Partial<DocumentLine>): D => ({
    ...document,
    lines: document.lines.map((line, index) => (index === 0 ? { ...line, ...change } : line)),
  });

  const PO_LINES = 'The purchase order is not priced line for line from the supplier’s prices.';
  const PO_TOTAL = 'The purchase order’s total is not the supplier’s prices plus GST.';
  const INVOICE_LINES = 'The invoice is not priced line for line from the website’s prices.';
  const INVOICE_TOTAL = 'The invoice’s total is not the website’s prices added up.';
  const QUOTE_LINES = 'The quote is not priced line for line from the website’s prices.';
  const QUOTE_TOTAL = 'The quote’s total is not the website’s prices added up.';

  test('finds nothing wrong with documents built from the order', () => {
    expect(problems(() => undefined)).toEqual([]);
  });

  describe('on the purchase order', () => {
    test('notices line amounts worked out from the customer’s prices, with nothing else wrong', () => {
      const found = problems((p) => {
        p.po = { ...p.po, lines: p.po.lines.map((line, index) => ({ ...line, amount: order.lines[index]!.priceIncGst * line.quantity })) };
      });
      expect(found).toEqual([PO_LINES]);
    });

    test('notices a unit price taken from the website', () => {
      expect(problems((p) => (p.po = firstLine(p.po, { unit: order.lines[0]!.priceIncGst })))).toEqual([PO_LINES]);
    });

    test('notices a quantity that is not the one ordered', () => {
      expect(problems((p) => (p.po = firstLine(p.po, { quantity: 3 })))).toEqual([PO_LINES]);
    });

    test('notices the customer’s delivery charge added as a line', () => {
      const found = problems((p) => {
        p.po = { ...p.po, lines: [...p.po.lines, { code: '', description: 'Delivery', quantity: 1, unit: order.shippingIncGst, amount: order.shippingIncGst }] };
      });
      expect(found).toEqual([PO_LINES]);
    });

    test('notices a line left off', () => {
      expect(problems((p) => (p.po = { ...p.po, lines: p.po.lines.slice(0, 1) }))).toEqual([PO_LINES]);
    });

    test.each<[string, (p: ReturnType<typeof papers>) => Partial<PurchaseOrder>]>([
      ['total', (p) => ({ total: p.invoice.total })],
      ['subtotal', (p) => ({ subtotalExGst: p.invoice.subtotalExGst })],
      ['GST', (p) => ({ gst: p.invoice.gst })],
    ])('notices a %s that is the customer’s', (_what, change) => {
      expect(problems((p) => (p.po = { ...p.po, ...change(p) }))).toEqual([PO_TOTAL]);
    });

    test('notices one that says its prices include GST, which the supplier’s do not', () => {
      expect(problems((p) => (p.po = { ...p.po, pricesIncludeGst: true }))).toEqual([
        'The purchase order says its prices include GST; the supplier’s prices do not.',
      ]);
    });
  });

  describe('on the invoice', () => {
    test('notices a unit price taken from the supplier’s list', () => {
      expect(problems((p) => (p.invoice = firstLine(p.invoice, { unit: order.lines[0]!.costExGst })))).toEqual([INVOICE_LINES]);
    });

    test('notices a line amount taken from the supplier’s list', () => {
      const cost = order.lines[0]!.costExGst * order.lines[0]!.quantity;
      expect(problems((p) => (p.invoice = firstLine(p.invoice, { amount: cost })))).toEqual([INVOICE_LINES]);
    });

    test('notices a quantity that is not the one ordered', () => {
      expect(problems((p) => (p.invoice = firstLine(p.invoice, { quantity: 1 })))).toEqual([INVOICE_LINES]);
    });

    test.each<[string, (p: ReturnType<typeof papers>) => Partial<CustomerDocument>]>([
      ['total', (p) => ({ total: p.po.total })],
      ['GST', (p) => ({ gst: p.po.gst })],
    ])('notices a %s that is the supplier’s', (_what, change) => {
      // The invoice's own email repeats the wrong figure faithfully, so only the sums can catch it.
      expect(problems((p) => (p.invoice = { ...p.invoice, ...change(p) }))).toEqual([INVOICE_TOTAL]);
    });

    test('notices a subtotal that is the supplier’s, even though the email repeats it faithfully', () => {
      expect(problems((p) => (p.invoice = { ...p.invoice, subtotalExGst: p.po.subtotalExGst }))).toEqual([INVOICE_TOTAL]);
    });

    test('notices one that does not say its prices include GST', () => {
      expect(problems((p) => (p.invoice = { ...p.invoice, pricesIncludeGst: false }))).toEqual([
        'The invoice does not say that its prices include GST, as the website’s prices do.',
      ]);
    });
  });

  describe('on the quote', () => {
    test('notices a unit price taken from the supplier’s list', () => {
      expect(problems((p) => (p.quote = firstLine(p.quote, { unit: order.lines[0]!.costExGst })))).toEqual([QUOTE_LINES]);
    });

    test('notices a total that is the purchase order’s', () => {
      expect(problems((p) => (p.quote = { ...p.quote, total: p.po.total }))).toEqual([QUOTE_TOTAL]);
    });

    test('notices a subtotal that is the purchase order’s total', () => {
      expect(problems((p) => (p.quote = { ...p.quote, subtotalExGst: p.po.total }))).toEqual([QUOTE_TOTAL]);
    });

    test('notices one that does not say its prices include GST', () => {
      expect(problems((p) => (p.quote = { ...p.quote, pricesIncludeGst: false }))).toEqual([
        'The quote does not say that its prices include GST, as the website’s prices do.',
      ]);
    });
  });

  describe('in the emails', () => {
    test('notices a supplier price quoted in the customer’s email', () => {
      const p = papers();
      const toCustomer = customerEmail(order, p.invoice);
      const leaky = { ...toCustomer, body: `${toCustomer.body}\nOur cost: $18.50` };
      expect(pricesKeptApart(order, p.quote, p.invoice, p.po, leaky, supplierEmail(order, p.po))).toEqual([
        'The customer’s email quotes $18.50, which is not on the invoice.',
      ]);
    });

    test('notices what the customer paid quoted in the supplier’s email', () => {
      const p = papers();
      const toSupplier = supplierEmail(order, p.po);
      const leaky = { ...toSupplier, body: `${toSupplier.body}\nCustomer paid $104.50` };
      expect(pricesKeptApart(order, p.quote, p.invoice, p.po, customerEmail(order, p.invoice), leaky)).toEqual([
        'The supplier’s email quotes $104.50, which is not on the purchase order.',
      ]);
    });
  });

  test('reports every problem it finds, not just the first', () => {
    const found = problems((p) => {
      p.invoice = { ...p.invoice, total: p.po.total };
      p.po = { ...p.po, total: 1 };
    });
    expect(found).toEqual([INVOICE_TOTAL, PO_TOTAL]);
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

  test('is half short at exactly ten dollars, and ten dollars short from one cent more', () => {
    expect(wrongPaymentFor(1000)).toEqual({ amount: 500, described: '$5.00 short' });
    expect(wrongPaymentFor(1001)).toEqual({ amount: 1, described: '$10.00 short' });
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
    // The hub's own words show it refused because of the amount, not because no payment had arrived.
    expect(wrong?.detail).toContain('The payment of $4.37 does not match the invoice total of $8.75.');
    expect(wrong?.detail).not.toContain('-$');
    expect(wrong?.detail).not.toContain('$10.00');
  });
});

describe('runTestOrder in its wording and at its edges', () => {
  const firstStep = async (order: Order): Promise<string> => (await runTestOrder(order)).steps[0]!.detail;

  test('says "items" for several and "item" for one', async () => {
    expect(await firstStep(PRACTICE_ORDER)).toBe('Jane Example asked for a quote on 2 items.');
    expect(await firstStep({ ...PRACTICE_ORDER, lines: [PRACTICE_ORDER.lines[0]!] })).toBe('Jane Example asked for a quote on 1 item.');
  });

  test('carries a delivery charge of a single cent onto the customer’s papers, and still passes', async () => {
    const result = await runTestOrder({ ...PRACTICE_ORDER, shippingIncGst: 1 });
    expect(result.steps.filter((step) => !step.ok)).toEqual([]);
    const [quote, invoice, order] = result.documents;
    expect(quote!.lines).toHaveLength(PRACTICE_ORDER.lines.length + 1);
    expect(invoice!.lines).toHaveLength(PRACTICE_ORDER.lines.length + 1);
    expect(order!.lines).toHaveLength(PRACTICE_ORDER.lines.length);
  });
});
