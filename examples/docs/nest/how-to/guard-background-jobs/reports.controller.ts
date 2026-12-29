import type { BunQueue } from "@bunnery/jobs";
import { InjectQueue } from "@bunnery/nest/jobs";
import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
} from "@nestjs/common";

@Controller("reports")
export class ReportsController {
  constructor(
    @InjectQueue("reports")
    private readonly queue: BunQueue<{ customer: string }, string>,
  ) {}

  @Post()
  async add(@Body() body: { customer: string }) {
    const job = await this.queue.add("monthly", body, {
      attempts: 3,
    });
    return { id: job.id };
  }

  @Get(":id")
  async status(@Param("id") id: string) {
    const job = await this.queue.getJob(id);
    if (!job) throw new NotFoundException();
    const { state, attemptsMade, returnValue } = job;
    const { failedReason: failed } = job;
    const error = failed && "code" in failed ? failed.code : undefined;
    return { state, attemptsMade, returnValue, error };
  }
}
