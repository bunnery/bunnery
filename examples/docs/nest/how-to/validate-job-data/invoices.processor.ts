import { JobData, Process, Processor } from "@bunnery/nest/jobs";
import type { Invoice } from "./invoice.schema";
import { InvoiceSchema } from "./invoice.schema";

@Processor("invoices")
export class InvoicesProcessor {
  /** Checked again before it runs, whoever added it. */
  @Process("send")
  send(@JobData({ schema: InvoiceSchema }) invoice: Invoice) {
    const euros = (invoice.cents / 100).toFixed(2);
    return `Sent ${invoice.customer} an invoice for ${euros} EUR`;
  }
}
