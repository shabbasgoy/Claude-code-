export interface Customer {
  name: string;
  company?: string;
  email: string;
  phone?: string;
  address: string[];
}

export interface Supplier {
  name: string;
  email: string;
}

export interface OrderLine {
  code: string;
  description: string;
  quantity: number;
  /** What the customer pays for one, as shown on the website (GST included). */
  priceIncGst: number;
  /** What the supplier charges for one (before GST). Never shown to the customer. */
  costExGst: number;
}

export interface Order {
  reference: string;
  customer: Customer;
  supplier: Supplier;
  lines: OrderLine[];
  /** Delivery charged to the customer (GST included); 0 when there is none. */
  shippingIncGst: number;
}

const wholeCents = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;

/**
 * Refuses an order whose numbers cannot make a sound document: every quantity
 * must be a whole number of at least one, and every price whole cents of zero
 * or more, small enough that the totals come out exact. Sums made from anything
 * else would be wrong in ways that are easy to miss on an invoice.
 */
export function checkOrder(order: Order): void {
  if (order.lines.length === 0) throw new Error(`Order ${order.reference} has no items on it.`);
  for (const line of order.lines) {
    const what = line.code || line.description;
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) {
      throw new Error(`Order ${order.reference}: the quantity of ${what} must be a whole number of 1 or more, not ${line.quantity}.`);
    }
    if (!wholeCents(line.priceIncGst)) {
      throw new Error(`Order ${order.reference}: the price of ${what} must be whole cents of zero or more, not ${line.priceIncGst}.`);
    }
    if (!wholeCents(line.costExGst)) {
      throw new Error(`Order ${order.reference}: the supplier cost of ${what} must be whole cents of zero or more, not ${line.costExGst}.`);
    }
  }
  if (!wholeCents(order.shippingIncGst)) {
    throw new Error(`Order ${order.reference}: the delivery charge must be whole cents of zero or more, not ${order.shippingIncGst}.`);
  }
  // Each figure can be sound and the sums still too big to hold exactly; a total that has lost cents must never reach a document.
  let customerTotal = order.shippingIncGst;
  let supplierTotal = 0;
  for (const line of order.lines) {
    customerTotal += line.priceIncGst * line.quantity;
    supplierTotal += line.costExGst * line.quantity;
  }
  if (!Number.isSafeInteger(customerTotal) || !Number.isSafeInteger(supplierTotal + Math.round(supplierTotal / 10))) {
    throw new Error(`Order ${order.reference}: the amounts are too large to add up exactly.`);
  }
}
