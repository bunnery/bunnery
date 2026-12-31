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

/** What the executor answers. */
interface Resized {
  width: number;
  bytes: number;
}

@Controller("media")
export class MediaController {
  constructor(
    @InjectQueue("media")
    private readonly queue: BunQueue<{ width: number }, Resized>,
  ) {}

  @Post("resize")
  async resize(@Body() body: { width: number }) {
    const job = await this.queue.add("resize", body);
    return { id: job.id };
  }

  @Get(":id")
  async status(@Param("id") id: string) {
    const job = await this.queue.getJob(id);
    if (!job) throw new NotFoundException();
    const { logs } = await this.queue.getJobLogs(id);
    return { state: job.state, result: job.returnValue, logs };
  }
}
