import type { Connections, Payment } from './connectors';
import { customerDocument, customerEmail, purchaseOrder, supplierEmail } from './documents';
import type { CustomerDocument, Email, Numbered, PurchaseOrder } from './documents';
import { formatAud } from './money';
import { checkOrder, type Order } from './order';

/** A step was asked for at a time the rules do not allow it. Nothing was done. */
export class StepRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StepRefused';
  }
}

/**
 * One order, from quote to the supplier's purchase order. The rules it keeps:
 * each document is made once, even when asked for twice at the same moment;
 * the customer is invoiced before any payment is looked for; and the supplier
 * is never sent a purchase order until a payment for the full invoice, made
 * against that invoice, has gone through.
 */
export class OrderFlow {
  private quote: Numbered<CustomerDocument> | undefined;
  private invoice: Numbered<CustomerDocument> | undefined;
  private invoiceEmail: Email | undefined;
  private payment: Payment | undefined;
  private order: Numbered<PurchaseOrder> | undefined;
  private orderEmail: Email | undefined;
  private readonly details: Order;
  private busy = false;

  constructor(
    details: Order,
    private readonly connections: Connections,
  ) {
    checkOrder(details);
    // Its own copy: what is invoiced and what is ordered must be the same order, whatever the caller does with theirs.
    this.details = structuredClone(details);
  }

  /**
   * Runs one step, and refuses a second while it is under way. Without this,
   * two requests arriving together (a double click, a retry) would both find
   * nothing made yet and each make their own.
   */
  private async step<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy) throw new StepRefused('Another step for this order is still under way.');
    this.busy = true;
    try {
      return await work();
    } finally {
      this.busy = false;
    }
  }

  makeQuote(): Promise<Numbered<CustomerDocument>> {
    return this.step(async () => {
      if (this.quote) throw new StepRefused(`Quote ${this.quote.number} has already been made for this order.`);
      this.quote = await this.connections.books.save(customerDocument('quote', this.details));
      return this.quote;
    });
  }

  sendInvoice(): Promise<{ invoice: Numbered<CustomerDocument>; email: Email }> {
    return this.step(() => this.invoiceStep());
  }

  confirmPayment(): Promise<Payment> {
    return this.step(() => this.paymentStep());
  }

  sendPurchaseOrder(): Promise<{ purchaseOrder: Numbered<PurchaseOrder>; email: Email }> {
    return this.step(() => this.purchaseOrderStep());
  }

  private async invoiceStep(): Promise<{ invoice: Numbered<CustomerDocument>; email: Email }> {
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

  private async paymentStep(): Promise<Payment> {
    if (!this.invoice || !this.invoiceEmail) throw new StepRefused('There is no invoice for this order yet.');
    const payment = await this.connections.payments.find(this.invoice.number);
    if (!payment) throw new StepRefused(`No payment has arrived for ${this.invoice.number} yet.`);
    if (payment.reference !== this.invoice.number) {
      throw new StepRefused(`The payment found is for ${payment.reference}, not for ${this.invoice.number}.`);
    }
    if (payment.status !== 'succeeded') {
      throw new StepRefused(`The payment for ${this.invoice.number} has not gone through (${payment.status}).`);
    }
    if (payment.amount !== this.invoice.total) {
      // A figure that is not whole cents cannot be written as money; it is still a mismatch, not a fault.
      const paid = Number.isSafeInteger(payment.amount) ? formatAud(payment.amount) : 'an amount that cannot be read as money';
      throw new StepRefused(`The payment of ${paid} does not match the invoice total of ${formatAud(this.invoice.total)}.`);
    }
    this.payment = payment;
    return payment;
  }

  private async purchaseOrderStep(): Promise<{ purchaseOrder: Numbered<PurchaseOrder>; email: Email }> {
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
