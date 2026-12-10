import { describe, expect, test } from 'vitest';
import { customerDocument, purchaseOrder } from '../src/engine/documents';
import { formatAud } from '../src/engine/money';
import { checkOrder, type Order } from '../src/engine/order';

const sound = (): Order => ({
  reference: 'Q-0001',
  customer: { name: 'Jane Example', email: 'jane@customer.example', address: ['1 Example Street', 'Perth WA 6000'] },
  supplier: { name: 'Practice Supplier Pty Ltd', email: 'orders@supplier.example' },
  lines: [{ code: '000001', description: 'Example round sling', quantity: 2, priceIncGst: 3300, costExGst: 1850 }],
  shippingIncGst: 1650,
});

const broken = (change: (order: Order) => void): Order => {
  const order = sound();
  change(order);
  return order;
};

describe('checkOrder', () => {
  test('accepts an order that adds up', () => {
    expect(() => checkOrder(sound())).not.toThrow();
  });

  test('accepts a free item and no delivery charge', () => {
    expect(() => checkOrder(broken((o) => ((o.lines[0]!.priceIncGst = 0), (o.shippingIncGst = 0))))).not.toThrow();
  });

  test.each<[string, (order: Order) => void, string]>([
    ['part of an item', (o) => (o.lines[0]!.quantity = 0.5), 'quantity'],
    ['a negative quantity', (o) => (o.lines[0]!.quantity = -5), 'quantity'],
    ['a quantity of none', (o) => (o.lines[0]!.quantity = 0), 'quantity'],
    ['a quantity that is not a number', (o) => (o.lines[0]!.quantity = Number.NaN), 'quantity'],
    ['a price that is not whole cents', (o) => (o.lines[0]!.priceIncGst = 33.5), 'price'],
    ['a price that is not a number', (o) => (o.lines[0]!.priceIncGst = Number.NaN), 'price'],
    ['a negative price', (o) => (o.lines[0]!.priceIncGst = -1), 'price'],
    ['a negative supplier cost', (o) => (o.lines[0]!.costExGst = -1), 'cost'],
    ['a supplier cost that is not whole cents', (o) => (o.lines[0]!.costExGst = 18.5), 'cost'],
    ['a negative delivery charge', (o) => (o.shippingIncGst = -1), 'delivery'],
    ['nothing on it', (o) => (o.lines = []), 'no items'],
  ])('refuses an order with %s', (_what, change, word) => {
    expect(() => checkOrder(broken(change))).toThrow(word);
  });

  // In each of these every figure is sound on its own and only the sum named is too large to hold exactly.
  const only = (line: Partial<Order['lines'][number]>, shippingIncGst = 0): Order => ({
    ...sound(),
    lines: [{ code: '000001', description: 'Example', quantity: 1, priceIncGst: 0, costExGst: 0, ...line }],
    shippingIncGst,
  });
  test.each<[string, Order]>([
    ['a price times its quantity', only({ priceIncGst: 10_000_000_000, quantity: 10_000_000 })],
    ['a supplier cost times its quantity', only({ costExGst: 10_000_000_000, quantity: 10_000_000 })],
    ['a supplier cost once GST is added', only({ costExGst: 8_500_000_000_000_000 })],
    ['the prices once delivery is added', only({ priceIncGst: 1 }, Number.MAX_SAFE_INTEGER)],
  ])('refuses an order when %s is too large to add up exactly', (_what, order) => {
    expect(() => checkOrder(order)).toThrow('too large to add up exactly');
  });

  test('refuses lines that are each sound but too large together', () => {
    const order = only({ priceIncGst: Number.MAX_SAFE_INTEGER - 10 });
    order.lines.push({ ...order.lines[0]!, priceIncGst: 100 });
    expect(() => checkOrder(order)).toThrow('too large to add up exactly');
  });

  test('accepts the largest amounts that still add up exactly, and not one cent more', () => {
    // 8,188,362,958,855,446 cents plus its GST is exactly the largest number that can be held exactly.
    expect(() => checkOrder(only({ costExGst: 8_188_362_958_855_446 }))).not.toThrow();
    expect(() => checkOrder(only({ costExGst: 8_188_362_958_855_447 }))).toThrow('too large to add up exactly');
    expect(() => checkOrder(only({ priceIncGst: Number.MAX_SAFE_INTEGER }))).not.toThrow();
    expect(() => checkOrder(only({ priceIncGst: Number.MAX_SAFE_INTEGER - 1 }, 1))).not.toThrow();
    expect(() => checkOrder(only({ priceIncGst: Number.MAX_SAFE_INTEGER }, 1))).toThrow('too large to add up exactly');
  });
});

describe('documents', () => {
  test('are not made from an order that does not add up', () => {
    const order = broken((o) => (o.lines[0]!.quantity = -5));
    expect(() => customerDocument('invoice', order)).toThrow('quantity');
    expect(() => purchaseOrder(order)).toThrow('quantity');
  });
});

describe('formatAud', () => {
  test('refuses an amount that is not whole cents rather than print nonsense', () => {
    expect(() => formatAud(1098.9)).toThrow('whole cents');
    expect(() => formatAud(Number.NaN)).toThrow('whole cents');
  });
});

describe('checkOrder naming the item at fault', () => {
  test('uses the product code when there is one', () => {
    const order = broken((o) => {
      o.lines[0] = { ...o.lines[0]!, quantity: 0 };
    });
    expect(() => checkOrder(order)).toThrow('Order Q-0001: the quantity of 000001 must be a whole number of 1 or more, not 0.');
  });

  test('uses the description when there is no code', () => {
    const order = broken((o) => {
      o.lines[0] = { ...o.lines[0]!, code: '', quantity: 0 };
    });
    expect(() => checkOrder(order)).toThrow('Order Q-0001: the quantity of Example round sling must be a whole number of 1 or more, not 0.');
  });
});
