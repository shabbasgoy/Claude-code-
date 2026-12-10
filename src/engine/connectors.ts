import type { Email, Numbered, OrderDocument } from './documents';

export interface Payment {
  id: string;
  /** The invoice number the payment was made against. */
  reference: string;
  amount: number;
  status: 'succeeded' | 'pending' | 'failed';
}

/** Where quotes, invoices and purchase orders are kept (Xero, once it is connected). */
export interface Books {
  save<D extends OrderDocument>(document: D): Promise<Numbered<D>>;
}

/** Where payments are looked up (Stripe, once it is connected). */
export interface Payments {
  find(reference: string): Promise<Payment | undefined>;
}

export interface Mail {
  send(email: Email): Promise<void>;
}

export interface Connections {
  books: Books;
  payments: Payments;
  mail: Mail;
}

// The practice versions below only remember what they were asked to do. They
// never touch Xero, Stripe or a mail server, and number everything TEST-… so a
// practice document can never be mistaken for a real one.

const PREFIX = { quote: 'TEST-QU-', invoice: 'TEST-INV-', 'purchase-order': 'TEST-PO-' } as const;

export class PracticeBooks implements Books {
  readonly saved: Numbered[] = [];
  private failure: string | undefined;

  failNext(message: string): void {
    this.failure = message;
  }

  async save<D extends OrderDocument>(document: D): Promise<Numbered<D>> {
    const failure = this.failure;
    this.failure = undefined;
    if (failure !== undefined) throw new Error(failure);
    const made = this.saved.filter((doc) => doc.type === document.type).length;
    const numbered = { ...document, number: PREFIX[document.type] + String(made + 1).padStart(4, '0') };
    this.saved.push(numbered);
    return numbered;
  }
}

export class PracticePayments implements Payments {
  private readonly received: Payment[] = [];

  receive(reference: string, amount: number, status: Payment['status'] = 'succeeded'): Payment {
    const payment: Payment = { id: `pi_test_${String(this.received.length + 1).padStart(4, '0')}`, reference, amount, status };
    this.received.push(payment);
    return payment;
  }

  async find(reference: string): Promise<Payment | undefined> {
    // The latest word on an invoice is the one that counts.
    return this.received.filter((payment) => payment.reference === reference).at(-1);
  }
}

export class PracticeMail implements Mail {
  readonly sent: Email[] = [];
  private failure: string | undefined;

  failNext(message: string): void {
    this.failure = message;
  }

  async send(email: Email): Promise<void> {
    const failure = this.failure;
    this.failure = undefined;
    if (failure !== undefined) throw new Error(failure);
    this.sent.push(email);
  }
}
