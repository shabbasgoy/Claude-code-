import { describe, expect, test } from 'vitest';
import { customerDocument, customerEmail, purchaseOrder, supplierEmail } from '../src/engine/documents';
import type { Order } from '../src/engine/order';

const order: Order = {
  reference: 'Q-0001',
  customer: {
    name: 'Jane Example',
    company: 'Example Constructions Pty Ltd',
    email: 'jane@customer.example',
    phone: '0400 000 000',
    address: ['1 Example Street', 'Perth WA 6000'],
  },
  supplier: { name: 'Practice Supplier Pty Ltd', email: 'orders@supplier.example' },
  lines: [
    { code: '000001', description: 'Example round sling 2 t x 3 m', quantity: 2, priceIncGst: 3300, costExGst: 1850 },
    { code: '000002', description: 'Example bow shackle 4.75 t', quantity: 1, priceIncGst: 2200, costExGst: 1120 },
  ],
  shippingIncGst: 1650,
};

describe('customerDocument', () => {
  const invoice = customerDocument('invoice', order);

  test('is addressed to the customer', () => {
    expect(invoice.to).toEqual(order.customer);
  });
  test('prices each line at the website price, GST included', () => {
    expect(invoice.lines.slice(0, 2)).toEqual([
      { code: '000001', description: 'Example round sling 2 t x 3 m', quantity: 2, unit: 3300, amount: 6600 },
      { code: '000002', description: 'Example bow shackle 4.75 t', quantity: 1, unit: 2200, amount: 2200 },
    ]);
  });
  test('adds delivery as a line of its own', () => {
    expect(invoice.lines[2]).toEqual({ code: '', description: 'Delivery', quantity: 1, unit: 1650, amount: 1650 });
  });
  test('leaves delivery out when there is none to charge', () => {
    expect(customerDocument('invoice', { ...order, shippingIncGst: 0 }).lines).toHaveLength(2);
  });
  test('totals what the customer pays and shows the GST inside it', () => {
    expect([invoice.total, invoice.gst, invoice.subtotalExGst]).toEqual([10450, 950, 9500]);
    expect(invoice.pricesIncludeGst).toBe(true);
  });
  test('never shows what the supplier charges', () => {
    expect(JSON.stringify(invoice)).not.toContain('1850');
    expect(JSON.stringify(invoice)).not.toContain('1120');
  });
  test('makes a quote the same way', () => {
    expect(customerDocument('quote', order)).toMatchObject({ type: 'quote', total: 10450 });
  });
});

describe('purchaseOrder', () => {
  const po = purchaseOrder(order);

  test('is addressed to the supplier, for delivery to the customer', () => {
    expect(po.to).toEqual(order.supplier);
    expect(po.deliverTo).toEqual(order.customer);
  });
  test('prices each line at the supplier’s cost, before GST', () => {
    expect(po.lines).toEqual([
      { code: '000001', description: 'Example round sling 2 t x 3 m', quantity: 2, unit: 1850, amount: 3700 },
      { code: '000002', description: 'Example bow shackle 4.75 t', quantity: 1, unit: 1120, amount: 1120 },
    ]);
  });
  test('adds GST on top', () => {
    expect([po.subtotalExGst, po.gst, po.total]).toEqual([4820, 482, 5302]);
    expect(po.pricesIncludeGst).toBe(false);
  });
  test('never shows what the customer pays', () => {
    expect(JSON.stringify(po)).not.toContain('3300');
    expect(JSON.stringify(po)).not.toContain('10450');
  });
});

describe('customerEmail', () => {
  const email = customerEmail(order, { ...customerDocument('invoice', order), number: 'INV-0001' });

  test('goes to the customer with the invoice number in the subject', () => {
    expect(email.to).toBe('jane@customer.example');
    expect(email.subject).toBe('Invoice INV-0001 from Slingin Equipment');
  });
  test('says what is owed', () => {
    expect(email.body).toContain('Hi Jane,');
    expect(email.body).toContain('$104.50');
  });
});

describe('supplierEmail', () => {
  const email = supplierEmail(order, { ...purchaseOrder(order), number: 'PO-0001' });

  test('goes to the supplier with the purchase order number in the subject', () => {
    expect(email.to).toBe('orders@supplier.example');
    expect(email.subject).toBe('Purchase order PO-0001 from Slingin Equipment');
  });
  test('says where to deliver, and nothing about what the customer paid', () => {
    expect(email.body).toContain('Example Constructions Pty Ltd');
    expect(email.body).toContain('1 Example Street');
    expect(email.body).not.toContain('$104.50');
  });
});
