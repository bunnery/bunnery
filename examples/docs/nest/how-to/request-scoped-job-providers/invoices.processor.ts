import type { Job } from "@bunnery/jobs";
import type { InvoiceJob } from "./invoice.interface";
import { Process, Processor } from "@bunnery/nest/jobs";
import { Inject, Scope } from "@nestjs/common";
import { REQUEST } from "@nestjs/core";
import { Sent } from "./sent.service";
import { TenantDatabase } from "./tenant-database.service";

let built = 0;

// A fresh instance for every job, whose REQUEST is the job itself.
@Processor("invoices", { scope: Scope.REQUEST })
export class InvoicesProcessor {
  /** Which instance this is, counting from 1. */
  readonly instance = ++built;

  constructor(
    @Inject(REQUEST) private readonly job: Job<InvoiceJob>,
    private readonly database: TenantDatabase,
    private readonly sent: Sent,
  ) {}

  @Process()
  send() {
    const { tenant, number } = this.job.data;
    this.sent.record(
      `invoice ${number} for ${tenant}: processor ${this.instance}, connection ${this.database.connection} to ${this.database.tenant}'s database`,
    );
  }
}
