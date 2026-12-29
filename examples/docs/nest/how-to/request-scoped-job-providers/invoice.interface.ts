/** An invoice to send, for one tenant of the app. */
export interface InvoiceJob {
  /** The tenant the invoice belongs to. */
  tenant: string;
  /** The invoice's number. */
  number: number;
}
