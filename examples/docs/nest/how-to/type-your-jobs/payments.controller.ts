import type { BunJobs, BunQueue } from "@bunnery/jobs";
import type { Payment, Receipt } from "./payment.schema";
import { InjectBunJobs, InjectQueue } from "@bunnery/nest/jobs";
import { Body, Controller, Get, Param, Post } from "@nestjs/common";
import { HeardService } from "./heard.service";

@Controller()
export class PaymentsController {
  constructor(
    @InjectQueue("payments")
    private readonly payments: BunQueue<Payment, Receipt>,
    @InjectBunJobs() private readonly jobs: BunJobs,
    private readonly heard: HeardService,
  ) {}

  @Post("payments")
  async pay(@Body() payment: Payment) {
    const job = await this.payments.add("pay", payment);
    return { id: job.id };
  }

  @Get("payments/:id")
  async receipt(@Param("id") id: string) {
    const job = await this.payments.getJob(id);
    return { state: job?.state, receipt: job?.returnValue };
  }

  @Get("heard")
  listHeard() {
    return this.heard.heard.toSorted();
  }

  @Post("reports")
  async report(@Body() body: { month: string }) {
    const job = await this.jobs.now("report", body);
    return { id: job.id };
  }
}
