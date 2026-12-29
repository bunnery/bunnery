import type { BunQueue } from "@bunnery/jobs";
import { JobDataValidationError } from "@bunnery/jobs";
import type { Invoice } from "./invoice.schema";
import { InjectQueue } from "@bunnery/nest/jobs";
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
} from "@nestjs/common";

@Controller("invoices")
export class InvoicesController {
  constructor(
    @InjectQueue("invoices")
    private readonly queue: BunQueue<Invoice, string>,
  ) {}

  @Post()
  async add(@Body() body: Invoice) {
    try {
      const job = await this.queue.add("send", body);
      return { id: job.id };
    } catch (error) {
      // The queue's schema refused it: nothing was added.
      if (!(error instanceof JobDataValidationError)) throw error;
      const issues = error.issues.map((i) => `${i.path}: ${i.message}`);
      throw new BadRequestException({ issues });
    }
  }

  @Get("counts")
  async counts() {
    const { waiting, completed, dead } = await this.queue.count();
    return { waiting, completed, dead };
  }
}
