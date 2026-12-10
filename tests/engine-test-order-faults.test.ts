/**
 * The practice run is only worth trusting if it fails when the hub underneath it is at fault.
 * Each test here breaks one thing beneath the run and expects the run to say so.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { runTestOrder } from '../src/engine/test-order';

type Fault =
  | 'none'
  | 'purchase order at customer prices'
  | 'customer figure in supplier email'
  | 'invoice subtotal from supplier'
  | 'first payment lost'
  | 'second request emails again before it is refused'
  | 'two requests at once each make an invoice'
  | 'second of two requests at once saves an invoice before it is refused'
  | 'second of two requests at once emails before it is refused'
  | 'second of two requests at once fails for another reason'
  | 'documents cannot be made';
const fault = vi.hoisted(() => ({ kind: 'none' as Fault, flowsBuilt: 0 }));

vi.mock('../src/engine/documents', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/engine/documents')>();
  const purchaseOrder: typeof real.purchaseOrder = (order) => {
    const made = real.purchaseOrder(order);
    if (fault.kind !== 'purchase order at customer prices') return made;
    const lines = made.lines.map((line, index) => {
      const unit = order.lines[index]!.priceIncGst;
      return { ...line, unit, amount: unit * line.quantity };
    });
    const subtotalExGst = lines.reduce((sum, line) => sum + line.amount, 0);
    const gst = Math.round(subtotalExGst / 10);
    return { ...made, lines, subtotalExGst, gst, total: subtotalExGst + gst };
  };
  const supplierEmail: typeof real.supplierEmail = (order, document) => {
    const email = real.supplierEmail(order, document);
    return fault.kind === 'customer figure in supplier email' ? { ...email, body: `${email.body}\nCustomer paid $104.50` } : email;
  };
  const customerDocument: typeof real.customerDocument = (type, order) => {
    if (fault.kind === 'documents cannot be made') throw new Error('The documents could not be made.');
    const made = real.customerDocument(type, order);
    if (fault.kind !== 'invoice subtotal from supplier' || type !== 'invoice') return made;
    return { ...made, subtotalExGst: real.purchaseOrder(order).subtotalExGst };
  };
  return { ...real, purchaseOrder, supplierEmail, customerDocument };
});

vi.mock('../src/engine/connectors', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/engine/connectors')>();
  class PracticePayments extends real.PracticePayments {
    private lost = false;
    override receive(...given: Parameters<InstanceType<typeof real.PracticePayments>['receive']>) {
      if (fault.kind === 'first payment lost' && !this.lost) {
        this.lost = true;
        const [reference, amount, status = 'succeeded'] = given;
        return { id: 'pi_test_lost', reference, amount, status };
      }
      return super.receive(...given);
    }
  }
  return { ...real, PracticePayments };
});

vi.mock('../src/engine/flow', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/engine/flow')>();
  type Given = ConstructorParameters<typeof real.OrderFlow>;
  class OrderFlow extends real.OrderFlow {
    private readonly given: Given;
    /** The practice run builds the order's own flow first and its twin (for the double click) second. */
    private readonly twin: boolean;
    private invoicesAskedFor = 0;

    constructor(...given: Given) {
      super(...given);
      this.given = given;
      fault.flowsBuilt += 1;
      this.twin = fault.flowsBuilt === 2;
    }

    override async sendInvoice(): ReturnType<InstanceType<typeof real.OrderFlow>['sendInvoice']> {
      this.invoicesAskedFor += 1;
      if (fault.kind === 'two requests at once each make an invoice' && this.twin) {
        // No guard: each request finds nothing made yet and makes its own.
        return new real.OrderFlow(...this.given).sendInvoice();
      }
      if (this.twin && this.invoicesAskedFor === 2) {
        const [order, connections] = this.given;
        if (fault.kind === 'second of two requests at once saves an invoice before it is refused') {
          const documents = await vi.importActual<typeof import('../src/engine/documents')>('../src/engine/documents');
          await connections.books.save(documents.customerDocument('invoice', order));
        }
        if (fault.kind === 'second of two requests at once emails before it is refused') {
          await connections.mail.send({ to: order.customer.email, subject: 'Sent a second time', body: 'This should never have gone.' });
        }
        if (fault.kind === 'second of two requests at once fails for another reason') throw new Error('The connection dropped.');
      }
      if (fault.kind === 'second request emails again before it is refused' && !this.twin && this.invoicesAskedFor === 2) {
        const [order, connections] = this.given;
        await connections.mail.send({ to: order.customer.email, subject: 'Sent a second time', body: 'This should never have gone.' });
      }
      return super.sendInvoice();
    }
  }
  return { ...real, OrderFlow };
});

const PRICES_STEP = 'Each side only sees its own prices';
const TWICE_STEP = 'Nothing is sent twice';
const TOGETHER_STEP = 'Two requests at the same moment send one document';
const WRONG_AMOUNT_STEP = 'A payment for the wrong amount is not accepted';
const WARNING = 'Do not rely on the hub until it is fixed.';

beforeEach(() => {
  fault.kind = 'none';
  fault.flowsBuilt = 0;
});

const failed = (result: Awaited<ReturnType<typeof runTestOrder>>): string[] => result.steps.filter((step) => !step.ok).map((step) => step.title);

describe('runTestOrder when the hub is at fault', () => {
  test('with nothing broken, every step passes', async () => {
    const result = await runTestOrder();
    expect(result.steps.filter((step) => !step.ok)).toEqual([]);
    expect(result.ok).toBe(true);
  });

  test('fails when the purchase order is priced from the customer’s prices', async () => {
    fault.kind = 'purchase order at customer prices';
    const result = await runTestOrder();
    expect(result.ok).toBe(false);
    const step = result.steps.find((candidate) => candidate.title === PRICES_STEP);
    expect(step?.ok).toBe(false);
    expect(step?.detail).toContain('The purchase order is not priced line for line from the supplier’s prices.');
    expect(step?.detail).toContain(WARNING);
    expect(result.steps.filter((candidate) => !candidate.ok).map((candidate) => candidate.title)).toEqual([PRICES_STEP]);
  });

  test('fails when the supplier’s email carries what the customer paid', async () => {
    fault.kind = 'customer figure in supplier email';
    const result = await runTestOrder();
    expect(result.ok).toBe(false);
    const step = result.steps.find((candidate) => candidate.title === PRICES_STEP);
    expect(step?.ok).toBe(false);
    expect(step?.detail).toContain('The supplier’s email quotes $104.50, which is not on the purchase order.');
  });

  test('fails when the invoice carries the supplier’s subtotal', async () => {
    fault.kind = 'invoice subtotal from supplier';
    const result = await runTestOrder();
    expect(result.ok).toBe(false);
    const step = result.steps.find((candidate) => candidate.title === PRICES_STEP);
    expect(step?.ok).toBe(false);
    expect(step?.detail).toContain('The invoice’s total is not the website’s prices added up.');
  });

  test('does not count the wrong-amount rule as held when the wrong payment never arrived to test it', async () => {
    fault.kind = 'first payment lost';
    const result = await runTestOrder();
    const step = result.steps.find((candidate) => candidate.title === WRONG_AMOUNT_STEP);
    expect(step?.ok).toBe(false);
    expect(step?.detail).toContain(WARNING);
    expect(result.ok).toBe(false);
  });

  test('fails when a second request for the invoice is refused only after emailing the customer again', async () => {
    fault.kind = 'second request emails again before it is refused';
    const result = await runTestOrder();
    expect(failed(result)).toEqual([TWICE_STEP]);
    expect(result.steps.find((candidate) => candidate.title === TWICE_STEP)?.detail).toContain(WARNING);
    expect(result.ok).toBe(false);
  });

  test('fails when two requests at the same moment each make their own invoice', async () => {
    fault.kind = 'two requests at once each make an invoice';
    const result = await runTestOrder();
    expect(failed(result)).toEqual([TOGETHER_STEP]);
    expect(result.steps.find((candidate) => candidate.title === TOGETHER_STEP)?.detail).toContain(WARNING);
    expect(result.ok).toBe(false);
  });
});

describe('runTestOrder when a double click goes wrong in other ways', () => {
  const faults: Fault[] = [
    'second of two requests at once saves an invoice before it is refused',
    'second of two requests at once emails before it is refused',
    'second of two requests at once fails for another reason',
  ];
  test.each(faults)('fails when the %s', async (kind) => {
    fault.kind = kind;
    const result = await runTestOrder();
    expect(failed(result)).toEqual([TOGETHER_STEP]);
    expect(result.ok).toBe(false);
  });
});

describe('runTestOrder when it cannot finish', () => {
  test('reports the run as failed, says why, and counts nothing as paid', async () => {
    fault.kind = 'documents cannot be made';
    const result = await runTestOrder();
    expect(result.ok).toBe(false);
    const last = result.steps[result.steps.length - 1]!;
    expect(last).toMatchObject({ title: 'The practice run stopped early', detail: 'The documents could not be made.', ok: false });
    expect(result.paid).toBe('$0.00');
  });
});
