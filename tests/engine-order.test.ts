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
    ['a line too large to add up exactly', (o) => ((o.lines[0]!.priceIncGst = Number.MAX_SAFE_INTEGER), (o.lines[0]!.quantity = 3)), 'too large'],
    ['a total too large to add up exactly', (o) => (o.lines = [o.lines[0]!, { ...o.lines[0]!, quantity: 1, priceIncGst: Number.MAX_SAFE_INTEGER - 10 }]), 'too large'],
    ['a supplier total too large to add up exactly', (o) => ((o.lines[0]!.costExGst = Number.MAX_SAFE_INTEGER), (o.lines[0]!.quantity = 2)), 'too large'],
  ])('refuses an order with %s', (_what, change, word) => {
    expect(() => checkOrder(broken(change))).toThrow(word);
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
