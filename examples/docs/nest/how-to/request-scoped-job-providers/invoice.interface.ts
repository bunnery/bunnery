/** An invoice to send, for one tenant of the app. */
export interface InvoiceJob {
  /** The tenant the invoice belongs to. */
  tenant: string;
  /** The invoice's number. */
  number: number;
}

/** What a tenant's durable tree gets as its REQUEST: the strategy's payload. */
export interface TenantRequest {
  /** The tenant the tree belongs to. */
  tenant: string;
}
