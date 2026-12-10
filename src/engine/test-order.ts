import type { PracticeDocument, PracticeEmail, PracticeStep, TestOrderResult } from '../shared';
import { PracticeBooks, PracticeMail, PracticePayments } from './connectors';
import type { Numbered, OrderDocument } from './documents';
import { OrderFlow, StepRefused } from './flow';
import { formatAud } from './money';
import type { Order } from './order';

/** A made-up order. Every name, address, product and price here is invented. */
export const PRACTICE_ORDER: Order = {
  reference: 'PRACTICE-0001',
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

/**
 * Runs one made-up order from quote request to the supplier's purchase order,
 * using practice stand-ins for Xero, Stripe and email, and tries to break each
 * rule on the way. Nothing leaves the computer.
 */
export async function runTestOrder(order: Order = PRACTICE_ORDER): Promise<TestOrderResult> {
  const books = new PracticeBooks();
  const payments = new PracticePayments();
  const mail = new PracticeMail();
  const flow = new OrderFlow(order, { books, payments, mail });

  const steps: PracticeStep[] = [];
  const documents: PracticeDocument[] = [];
  const emails: PracticeEmail[] = [];
  const done = (where: string, title: string, detail: string): void => {
    steps.push({ title, detail, where, ok: true });
  };
  /** Records a rule: it holds when the attempt to break it was refused. */
  const check = async (title: string, held: string, attempt: () => Promise<unknown>, proof: () => boolean = () => true): Promise<void> => {
    const refusal = await refusalOf(attempt);
    const ok = refusal !== null && proof();
    steps.push({ title, detail: ok ? `${held} The hub said: “${refusal}”` : 'This rule did NOT hold. Do not rely on the hub until it is fixed.', where: 'Hub', ok, check: true });
  };

  let paid = formatAud(0);
  try {
    const itemCount = order.lines.length;
    done('Website', 'Quote request received from the website', `${order.customer.name} asked for a quote on ${itemCount} ${itemCount === 1 ? 'item' : 'items'}.`);

    const quote = await flow.makeQuote();
    documents.push(show('Quote', quote));
    done('Xero', `Quote ${quote.number} prepared`, `${formatAud(quote.total)} including GST, at the prices shown on the website.`);

    await check('Purchase order held back before the invoice', 'A purchase order was asked for before the customer had been invoiced, and was refused.', () => flow.sendPurchaseOrder());

    const { invoice, email: toCustomer } = await flow.sendInvoice();
    documents.push(show('Invoice', invoice));
    emails.push({ label: 'Email to the customer', ...toCustomer });
    done('Xero and email', `Invoice ${invoice.number} made and emailed to the customer`, `${formatAud(invoice.total)} including GST, sent to ${toCustomer.to}`);

    await check('Order waits while the invoice is unpaid', 'The payment was looked for before the customer had paid, and the order stayed where it was.', () => flow.confirmPayment());
    await check('Purchase order held back until the payment is confirmed', 'A purchase order was asked for while the invoice was unpaid, and was refused.', () => flow.sendPurchaseOrder());

    payments.receive(invoice.number, invoice.total - 1000);
    await check('A payment for the wrong amount is not accepted', 'A payment that was $10.00 short arrived, and was not counted as paying the invoice.', () => flow.confirmPayment());

    payments.receive(invoice.number, invoice.total);
    const payment = await flow.confirmPayment();
    paid = formatAud(payment.amount);
    done('Stripe', 'Payment confirmed', `${paid} received against ${invoice.number} (payment ${payment.id}).`);

    const { purchaseOrder, email: toSupplier } = await flow.sendPurchaseOrder();
    documents.push(show('Purchase order', purchaseOrder));
    emails.push({ label: 'Email to the supplier', ...toSupplier });
    done(
      'Xero and email',
      `Purchase order ${purchaseOrder.number} made and emailed to the supplier`,
      `${formatAud(purchaseOrder.subtotalExGst)} plus GST at the supplier’s prices, for delivery straight to the customer, sent to ${toSupplier.to}`,
    );

    const [savedBefore, sentBefore] = [books.saved.length, mail.sent.length];
    await check(
      'Nothing is sent twice',
      'The invoice and the purchase order were both asked for a second time, and both were refused.',
      async () => {
        const first = await refusalOf(() => flow.sendInvoice());
        if (first === null) return;
        await flow.sendPurchaseOrder();
      },
      () => books.saved.length === savedBefore && mail.sent.length === sentBefore,
    );

    const customerSide = JSON.stringify([show('Quote', quote), show('Invoice', invoice), toCustomer]);
    const supplierSide = JSON.stringify([show('Purchase order', purchaseOrder), toSupplier]);
    const supplierFigures = [...order.lines.map((line) => line.costExGst), purchaseOrder.subtotalExGst, purchaseOrder.total].map(formatAud);
    const customerFigures = [...order.lines.map((line) => line.priceIncGst), invoice.total].map(formatAud);
    const separate = !supplierFigures.some((figure) => customerSide.includes(figure)) && !customerFigures.some((figure) => supplierSide.includes(figure));
    steps.push({
      title: 'Each side only sees its own prices',
      detail: separate
        ? 'The customer’s quote, invoice and email show the website’s prices and none of the supplier’s. The supplier’s purchase order and email show the supplier’s prices and nothing the customer paid.'
        : 'A price meant for one side appeared in a document for the other. Do not rely on the hub until it is fixed.',
      where: 'Hub',
      ok: separate,
      check: true,
    });
  } catch (error) {
    steps.push({ title: 'The practice run stopped early', detail: error instanceof Error ? error.message : String(error), where: 'Hub', ok: false });
  }

  return {
    ok: steps.every((step) => step.ok),
    steps,
    documents,
    emails,
    customer: order.customer.name,
    itemCount: order.lines.length,
    paid,
  };
}

/** The reason a step was refused, or null when it was (wrongly) allowed. Any other failure is passed on. */
async function refusalOf(attempt: () => Promise<unknown>): Promise<string | null> {
  try {
    await attempt();
    return null;
  } catch (error) {
    if (error instanceof StepRefused) return error.message;
    throw error;
  }
}

/** A document laid out for the Dashboard, with its money written as dollars. */
function show(title: string, document: Numbered<OrderDocument>): PracticeDocument {
  const lines = document.lines.map((line) => ({
    quantity: line.quantity,
    code: line.code,
    description: line.description,
    unit: formatAud(line.unit),
    amount: formatAud(line.amount),
  }));
  if (document.type === 'purchase-order') {
    const customer = document.deliverTo;
    return {
      title,
      number: document.number,
      to: document.to.name,
      deliverTo: [customer.company, customer.name, ...customer.address].filter((part): part is string => Boolean(part)),
      lines,
      totals: [
        { label: 'Subtotal', value: formatAud(document.subtotalExGst) },
        { label: 'GST', value: formatAud(document.gst) },
        { label: 'Total', value: formatAud(document.total) },
      ],
    };
  }
  return {
    title,
    number: document.number,
    to: document.to.company ? `${document.to.name}, ${document.to.company}` : document.to.name,
    lines,
    totals: [
      { label: 'Includes GST of', value: formatAud(document.gst) },
      { label: document.type === 'quote' ? 'Total quoted' : 'Total to pay', value: formatAud(document.total) },
    ],
  };
}
