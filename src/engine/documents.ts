import { formatAud, gstInside, gstOnTop } from './money';
import { checkOrder, type Customer, type Order, type Supplier } from './order';

export interface DocumentLine {
  code: string;
  description: string;
  quantity: number;
  unit: number;
  amount: number;
}

interface Totals {
  lines: DocumentLine[];
  subtotalExGst: number;
  gst: number;
  total: number;
  pricesIncludeGst: boolean;
}

export interface CustomerDocument extends Totals {
  type: 'quote' | 'invoice';
  reference: string;
  to: Customer;
}

export interface PurchaseOrder extends Totals {
  type: 'purchase-order';
  reference: string;
  to: Supplier;
  deliverTo: Customer;
}

export type OrderDocument = CustomerDocument | PurchaseOrder;
export type Numbered<D extends OrderDocument = OrderDocument> = D & { number: string };

export interface Email {
  to: string;
  subject: string;
  body: string;
}

const BUSINESS = 'Slingin Equipment';

/** A quote or an invoice: what the customer pays, at the website's prices. */
export function customerDocument(type: 'quote' | 'invoice', order: Order): CustomerDocument {
  checkOrder(order);
  const lines: DocumentLine[] = order.lines.map((line) => ({
    code: line.code,
    description: line.description,
    quantity: line.quantity,
    unit: line.priceIncGst,
    amount: line.priceIncGst * line.quantity,
  }));
  if (order.shippingIncGst > 0) {
    lines.push({ code: '', description: 'Delivery', quantity: 1, unit: order.shippingIncGst, amount: order.shippingIncGst });
  }
  const total = sum(lines);
  const gst = gstInside(total);
  return { type, reference: order.reference, to: order.customer, lines, subtotalExGst: total - gst, gst, total, pricesIncludeGst: true };
}

/** What we buy from the supplier, at the supplier's prices, sent straight to the customer. */
export function purchaseOrder(order: Order): PurchaseOrder {
  checkOrder(order);
  const lines: DocumentLine[] = order.lines.map((line) => ({
    code: line.code,
    description: line.description,
    quantity: line.quantity,
    unit: line.costExGst,
    amount: line.costExGst * line.quantity,
  }));
  const subtotalExGst = sum(lines);
  const gst = gstOnTop(subtotalExGst);
  return {
    type: 'purchase-order',
    reference: order.reference,
    to: order.supplier,
    deliverTo: order.customer,
    lines,
    subtotalExGst,
    gst,
    total: subtotalExGst + gst,
    pricesIncludeGst: false,
  };
}

export function customerEmail(order: Order, document: Numbered<CustomerDocument>): Email {
  const first = order.customer.name.split(/\s+/)[0] ?? order.customer.name;
  const isQuote = document.type === 'quote';
  const body = [
    `Hi ${first},`,
    '',
    isQuote
      ? `Thank you for your enquiry. Your quote ${document.number} is below.`
      : `Thank you for your order. Your invoice ${document.number} is below.`,
    '',
    ...document.lines.map(lineText),
    '',
    `Total ${isQuote ? 'quoted' : 'to pay'}: ${formatAud(document.total)} (includes GST of ${formatAud(document.gst)})`,
    '',
    isQuote
      ? 'Reply to this email if you would like to go ahead.'
      : 'Your order is sent to our supplier as soon as the payment is confirmed.',
    '',
    BUSINESS,
  ].join('\n');
  return { to: order.customer.email, subject: `${isQuote ? 'Quote' : 'Invoice'} ${document.number} from ${BUSINESS}`, body };
}

export function supplierEmail(order: Order, document: Numbered<PurchaseOrder>): Email {
  const customer = order.customer;
  const body = [
    `Hi ${order.supplier.name},`,
    '',
    `Please supply the items on purchase order ${document.number} and send them straight to our customer.`,
    '',
    ...document.lines.map(lineText),
    '',
    `Subtotal: ${formatAud(document.subtotalExGst)}`,
    `GST: ${formatAud(document.gst)}`,
    `Total: ${formatAud(document.total)}`,
    '',
    'Deliver to:',
    ...[customer.company, customer.name, ...customer.address, customer.phone].filter((part): part is string => Boolean(part)),
    '',
    BUSINESS,
  ].join('\n');
  return { to: order.supplier.email, subject: `Purchase order ${document.number} from ${BUSINESS}`, body };
}

/**
 * The dollar amounts written in some words that do not come from the given
 * document. An email about a document should quote that document and nothing
 * else, so anything found here is a figure that leaked in from elsewhere.
 * Whole amounts are compared, so $3.00 is never mistaken for part of $33.00.
 */
export function foreignFigures(text: string, document: OrderDocument): string[] {
  const own = new Set(
    [...document.lines.flatMap((line) => [line.unit, line.amount]), document.subtotalExGst, document.gst, document.total].map(formatAud),
  );
  const written = text.match(/\$[\d,]+\.\d{2}/g) ?? [];
  return [...new Set(written.filter((figure) => !own.has(figure)))];
}

function lineText(line: DocumentLine): string {
  const code = line.code ? `${line.code}  ` : '';
  return `${line.quantity} x ${code}${line.description} @ ${formatAud(line.unit)} = ${formatAud(line.amount)}`;
}

function sum(lines: DocumentLine[]): number {
  return lines.reduce((total, line) => total + line.amount, 0);
}
