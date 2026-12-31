import type { Job } from "@bunnery/jobs";
import type { Payment, Receipt } from "./payment.schema";
import { OnWorkerEvent, Process, Processor } from "@bunnery/nest/jobs";
import { HeardService } from "./heard.service";

@Processor("payments")
export class PaymentsProcessor {
  constructor(private readonly heard: HeardService) {}

  /** Must answer with a Receipt: anything else is a compile error. */
  @Process<Receipt>("pay")
  pay(job: Job<Payment>): Receipt {
    return { customer: job.data.customer, paid: job.data.cents };
  }

  /** The worker's "completed" event, with the job's types named. */
  @OnWorkerEvent<Payment, Receipt, "completed">("completed")
  paid(job: Job<Payment, Receipt>, receipt: Receipt) {
    this.heard.heard.push(`${job.data.customer} paid ${receipt.paid}`);
  }
}
