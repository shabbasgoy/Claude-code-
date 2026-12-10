import type { Connections, Payment } from './connectors';
import { customerDocument, customerEmail, purchaseOrder, supplierEmail } from './documents';
import type { CustomerDocument, Email, Numbered, PurchaseOrder } from './documents';
import { formatAud } from './money';
import type { Order } from './order';

/** A step was asked for at a time the rules do not allow it. Nothing was done. */
export class StepRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StepRefused';
  }
}

/**
 * One order, from quote to the supplier's purchase order. The rules it keeps:
 * each document is made once; the customer is invoiced before any payment is
 * looked for; and the supplier is never sent a purchase order until a payment
 * for the full invoice has gone through.
 */
export class OrderFlow {
  private quote: Numbered<CustomerDocument> | undefined;
  private invoice: Numbered<CustomerDocument> | undefined;
  private invoiceEmail: Email | undefined;
  private payment: Payment | undefined;
  private order: Numbered<PurchaseOrder> | undefined;
  private orderEmail: Email | undefined;

  constructor(
    private readonly details: Order,
    private readonly connections: Connections,
  ) {}

  async makeQuote(): Promise<Numbered<CustomerDocument>> {
    if (this.quote) throw new StepRefused(`Quote ${this.quote.number} has already been made for this order.`);
    this.quote = await this.connections.books.save(customerDocument('quote', this.details));
    return this.quote;
  }

  async sendInvoice(): Promise<{ invoice: Numbered<CustomerDocument>; email: Email }> {
    if (this.invoice && this.invoiceEmail) {
      throw new StepRefused(`Invoice ${this.invoice.number} has already been sent for this order.`);
    }
    // If only the email failed last time, the invoice is kept and just sent again.
    this.invoice ??= await this.connections.books.save(customerDocument('invoice', this.details));
    const email = customerEmail(this.details, this.invoice);
    await this.connections.mail.send(email);
    this.invoiceEmail = email;
    return { invoice: this.invoice, email };
  }

  async confirmPayment(): Promise<Payment> {
    if (!this.invoice || !this.invoiceEmail) throw new StepRefused('There is no invoice for this order yet.');
    const payment = await this.connections.payments.find(this.invoice.number);
    if (!payment) throw new StepRefused(`No payment has arrived for ${this.invoice.number} yet.`);
    if (payment.status !== 'succeeded') {
      throw new StepRefused(`The payment for ${this.invoice.number} has not gone through (${payment.status}).`);
    }
    if (payment.amount !== this.invoice.total) {
      throw new StepRefused(
        `The payment of ${formatAud(payment.amount)} does not match the invoice total of ${formatAud(this.invoice.total)}.`,
      );
    }
    this.payment = payment;
    return payment;
  }

  async sendPurchaseOrder(): Promise<{ purchaseOrder: Numbered<PurchaseOrder>; email: Email }> {
    if (!this.payment) {
      throw new StepRefused('The purchase order is not sent until the customer’s payment is confirmed.');
    }
    if (this.order && this.orderEmail) {
      throw new StepRefused(`Purchase order ${this.order.number} has already been sent for this order.`);
    }
    this.order ??= await this.connections.books.save(purchaseOrder(this.details));
    const email = supplierEmail(this.details, this.order);
    await this.connections.mail.send(email);
    this.orderEmail = email;
    return { purchaseOrder: this.order, email };
  }
}
