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
