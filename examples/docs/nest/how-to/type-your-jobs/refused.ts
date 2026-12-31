import type { Job } from "@bunnery/jobs";
import type { Payment, Receipt } from "./payment.schema";
import {
  DefineJob,
  OnWorkerEvent,
  Process,
  Processor,
} from "@bunnery/nest/jobs";
import { ReportSchema } from "./payment.schema";

// Each line below the comment that says why is a compile error.
@Processor("payments")
export class Refused {
  // @ts-expect-error: a Receipt was promised, and this answers a string.
  @Process<Receipt>("pay")
  pay(job: Job<Payment>): string {
    return job.data.customer;
  }

  // @ts-expect-error: the plain form types the job Job<unknown, unknown>.
  @OnWorkerEvent("completed")
  paid(job: Job<Payment, Receipt>, receipt: Receipt) {
    console.log(job.data.customer, receipt.paid);
  }

  // @ts-expect-error: "dead" hands over the last error, not a Receipt.
  @OnWorkerEvent<Payment, Receipt, "dead">("dead")
  died(job: Job<Payment, Receipt>, receipt: Receipt) {
    console.log(job.data.customer, receipt.paid);
  }

  // @ts-expect-error: the result schema takes a Report, not a Receipt.
  @DefineJob<Receipt>("refund", { schema: { result: ReportSchema } })
  refund(job: Job<Payment>): Receipt {
    return { customer: job.data.customer, paid: -job.data.cents };
  }

  // Untyped, as before: any method fits, and the job is untyped.
  @Process("log")
  log(job: Job) {
    console.log(job.name);
  }
}
