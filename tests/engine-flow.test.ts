import { describe, expect, test } from 'vitest';
import { PracticeBooks, PracticeMail, PracticePayments } from '../src/engine/connectors';
import { OrderFlow, StepRefused } from '../src/engine/flow';
import type { Order } from '../src/engine/order';

const order: Order = {
  reference: 'Q-0001',
  customer: { name: 'Jane Example', email: 'jane@customer.example', address: ['1 Example Street', 'Perth WA 6000'] },
  supplier: { name: 'Practice Supplier Pty Ltd', email: 'orders@supplier.example' },
  lines: [{ code: '000001', description: 'Example round sling', quantity: 2, priceIncGst: 3300, costExGst: 1850 }],
  shippingIncGst: 0,
};

function setUp() {
  const books = new PracticeBooks();
  const payments = new PracticePayments();
  const mail = new PracticeMail();
  const flow = new OrderFlow(order, { books, payments, mail });
  return { books, payments, mail, flow };
}

describe('OrderFlow', () => {
  test('makes a quote in the books, numbered by the books', async () => {
    const { flow, books } = setUp();
    const quote = await flow.makeQuote();
    expect(quote).toMatchObject({ type: 'quote', number: 'TEST-QU-0001', total: 6600 });
    expect(books.saved).toEqual([quote]);
  });

  test('makes the invoice and emails it to the customer', async () => {
    const { flow, mail } = setUp();
    const { invoice, email } = await flow.sendInvoice();
    expect(invoice).toMatchObject({ type: 'invoice', number: 'TEST-INV-0001', total: 6600 });
    expect(mail.sent).toEqual([email]);
    expect(email.to).toBe('jane@customer.example');
  });

  test('will not invoice the same order twice', async () => {
    const { flow, books, mail } = setUp();
    await flow.sendInvoice();
    await expect(flow.sendInvoice()).rejects.toBeInstanceOf(StepRefused);
    expect(books.saved).toHaveLength(1);
    expect(mail.sent).toHaveLength(1);
  });

  test('will not look for a payment before there is an invoice', async () => {
    const { flow } = setUp();
    await expect(flow.confirmPayment()).rejects.toThrow('no invoice');
  });

  test('says the invoice is unpaid while no payment has arrived', async () => {
    const { flow } = setUp();
    await flow.sendInvoice();
    await expect(flow.confirmPayment()).rejects.toThrow('No payment');
  });

  test('confirms a payment that matches the invoice', async () => {
    const { flow, payments } = setUp();
    const { invoice } = await flow.sendInvoice();
    payments.receive(invoice.number, 6600);
    expect(await flow.confirmPayment()).toMatchObject({ reference: 'TEST-INV-0001', amount: 6600, status: 'succeeded' });
  });

  test('will not accept a payment for a different amount', async () => {
    const { flow, payments } = setUp();
    const { invoice } = await flow.sendInvoice();
    payments.receive(invoice.number, 660);
    await expect(flow.confirmPayment()).rejects.toThrow('does not match');
  });

  test('will not accept a payment that has not gone through', async () => {
    const { flow, payments } = setUp();
    const { invoice } = await flow.sendInvoice();
    payments.receive(invoice.number, 6600, 'pending');
    await expect(flow.confirmPayment()).rejects.toThrow('has not gone through');
  });

  test('never sends a purchase order for an order that has not been paid', async () => {
    const { flow, books, mail } = setUp();
    await flow.sendInvoice();
    await expect(flow.sendPurchaseOrder()).rejects.toBeInstanceOf(StepRefused);
    expect(books.saved.map((doc) => doc.type)).toEqual(['invoice']);
    expect(mail.sent).toHaveLength(1);
  });

  test('sends the purchase order to the supplier once the payment is confirmed', async () => {
    const { flow, payments, mail } = setUp();
    const { invoice } = await flow.sendInvoice();
    payments.receive(invoice.number, 6600);
    await flow.confirmPayment();
    const { purchaseOrder, email } = await flow.sendPurchaseOrder();
    expect(purchaseOrder).toMatchObject({ type: 'purchase-order', number: 'TEST-PO-0001', subtotalExGst: 3700 });
    expect(email.to).toBe('orders@supplier.example');
    expect(mail.sent.at(-1)).toEqual(email);
  });

  test('will not send the purchase order twice', async () => {
    const { flow, payments, books } = setUp();
    const { invoice } = await flow.sendInvoice();
    payments.receive(invoice.number, 6600);
    await flow.confirmPayment();
    await flow.sendPurchaseOrder();
    await expect(flow.sendPurchaseOrder()).rejects.toBeInstanceOf(StepRefused);
    expect(books.saved.filter((doc) => doc.type === 'purchase-order')).toHaveLength(1);
  });

  test('does not email the customer when the books could not save the invoice', async () => {
    const { flow, books, mail } = setUp();
    books.failNext('Xero is not answering');
    await expect(flow.sendInvoice()).rejects.toThrow('Xero is not answering');
    expect(mail.sent).toEqual([]);
  });

  test('can try the invoice again after the books failed', async () => {
    const { flow, books } = setUp();
    books.failNext('Xero is not answering');
    await flow.sendInvoice().catch(() => undefined);
    expect((await flow.sendInvoice()).invoice.number).toBe('TEST-INV-0001');
  });
});

describe('OrderFlow when an email does not go out', () => {
  test('keeps the one invoice and only sends the email again', async () => {
    const { flow, books, mail } = setUp();
    mail.failNext('The mail server is not answering');
    await expect(flow.sendInvoice()).rejects.toThrow('The mail server is not answering');
    const { invoice } = await flow.sendInvoice();
    expect(invoice.number).toBe('TEST-INV-0001');
    expect(books.saved).toHaveLength(1);
    expect(mail.sent).toHaveLength(1);
  });

  test('keeps the one purchase order and only sends the email again', async () => {
    const { flow, payments, books, mail } = setUp();
    const { invoice } = await flow.sendInvoice();
    payments.receive(invoice.number, 6600);
    await flow.confirmPayment();
    mail.failNext('The mail server is not answering');
    await flow.sendPurchaseOrder().catch(() => undefined);
    await flow.sendPurchaseOrder();
    expect(books.saved.filter((doc) => doc.type === 'purchase-order')).toHaveLength(1);
    expect(mail.sent).toHaveLength(2);
  });

  test('will not make the quote twice', async () => {
    const { flow, books } = setUp();
    await flow.makeQuote();
    await expect(flow.makeQuote()).rejects.toBeInstanceOf(StepRefused);
    expect(books.saved).toHaveLength(1);
  });
});

describe('OrderFlow when a step is asked for twice at the same moment', () => {
  const outcomes = (results: PromiseSettledResult<unknown>[]) => results.map((result) => result.status).sort();

  test('makes and emails one invoice', async () => {
    const { flow, books, mail } = setUp();
    const results = await Promise.allSettled([flow.sendInvoice(), flow.sendInvoice()]);
    expect(outcomes(results)).toEqual(['fulfilled', 'rejected']);
    expect(books.saved).toHaveLength(1);
    expect(mail.sent).toHaveLength(1);
  });

  test('makes and emails one purchase order', async () => {
    const { flow, payments, books, mail } = setUp();
    const { invoice } = await flow.sendInvoice();
    payments.receive(invoice.number, 6600);
    await flow.confirmPayment();
    const results = await Promise.allSettled([flow.sendPurchaseOrder(), flow.sendPurchaseOrder()]);
    expect(outcomes(results)).toEqual(['fulfilled', 'rejected']);
    expect(books.saved.filter((doc) => doc.type === 'purchase-order')).toHaveLength(1);
    expect(mail.sent).toHaveLength(2);
  });

  test('makes one quote', async () => {
    const { flow, books } = setUp();
    const results = await Promise.allSettled([flow.makeQuote(), flow.makeQuote()]);
    expect(outcomes(results)).toEqual(['fulfilled', 'rejected']);
    expect(books.saved).toHaveLength(1);
  });

  test('refuses the second request rather than failing some other way', async () => {
    const { flow } = setUp();
    const [, second] = await Promise.allSettled([flow.sendInvoice(), flow.sendInvoice()]);
    expect(second).toMatchObject({ status: 'rejected', reason: expect.any(StepRefused) });
  });
});

describe('OrderFlow and the payment it is given', () => {
  test('will not accept a payment made against a different invoice', async () => {
    const books = new PracticeBooks();
    const mail = new PracticeMail();
    const payments = { find: async () => ({ id: 'pi_test_9999', reference: 'TEST-INV-9999', amount: 6600, status: 'succeeded' as const }) };
    const flow = new OrderFlow(order, { books, payments, mail });
    await flow.sendInvoice();
    await expect(flow.confirmPayment()).rejects.toThrow('TEST-INV-9999');
    await expect(flow.sendPurchaseOrder()).rejects.toBeInstanceOf(StepRefused);
  });
});

describe('OrderFlow and a payment whose amount is not sound', () => {
  test.each([6600.5, Number.NaN, Number.POSITIVE_INFINITY, -6600, 1e20])('refuses a payment of %s as a mismatch, and holds the purchase order back', async (amount) => {
    const books = new PracticeBooks();
    const mail = new PracticeMail();
    const payments = { find: async () => ({ id: 'pi_test_0001', reference: 'TEST-INV-0001', amount, status: 'succeeded' as const }) };
    const flow = new OrderFlow(order, { books, payments, mail });
    await flow.sendInvoice();
    const refusal = await flow.confirmPayment().catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(StepRefused);
    expect((refusal as Error).message).toContain('does not match the invoice total of $66.00');
    await expect(flow.sendPurchaseOrder()).rejects.toBeInstanceOf(StepRefused);
  });
});

describe('OrderFlow and the order it was given', () => {
  test('builds the purchase order from the order as it was invoiced, whatever happens to the caller’s copy', async () => {
    const mine = structuredClone(order);
    const books = new PracticeBooks();
    const payments = new PracticePayments();
    const mail = new PracticeMail();
    const flow = new OrderFlow(mine, { books, payments, mail });
    const { invoice } = await flow.sendInvoice();
    payments.receive(invoice.number, 6600);
    await flow.confirmPayment();
    mine.lines[0]!.quantity = 50;
    mine.supplier.email = 'someone@else.example';
    const { purchaseOrder, email } = await flow.sendPurchaseOrder();
    expect(purchaseOrder.subtotalExGst).toBe(3700);
    expect(email.to).toBe('orders@supplier.example');
  });

  test('will not start on an order that does not add up', () => {
    const broken = structuredClone(order);
    broken.lines[0]!.quantity = 0.5;
    expect(() => new OrderFlow(broken, { books: new PracticeBooks(), payments: new PracticePayments(), mail: new PracticeMail() })).toThrow('quantity');
  });
});

describe('OrderFlow when the invoice was made but its email never went', () => {
  test('does not look for a payment, or order from the supplier, until the customer has been sent the invoice', async () => {
    const { flow, payments, mail, books } = setUp();
    mail.failNext('The mail server is not answering');
    await flow.sendInvoice().catch(() => undefined);
    payments.receive('TEST-INV-0001', 6600);

    await expect(flow.confirmPayment()).rejects.toThrow('There is no invoice for this order yet.');
    await expect(flow.sendPurchaseOrder()).rejects.toBeInstanceOf(StepRefused);
    expect(books.saved.filter((doc) => doc.type === 'purchase-order')).toEqual([]);
  });
});

describe('the practice payments', () => {
  test('number each payment in turn, so two can be told apart', () => {
    const payments = new PracticePayments();
    expect(payments.receive('TEST-INV-0001', 100).id).toBe('pi_test_0001');
    expect(payments.receive('TEST-INV-0001', 200).id).toBe('pi_test_0002');
  });
});
