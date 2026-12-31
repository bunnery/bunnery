import process from "node:process";
import type { BunQueue, SummonController } from "@bunnery/jobs";
import { InjectQueue, InjectSummonController } from "@bunnery/nest/jobs";
import { Body, Controller, Get, Param, Post } from "@nestjs/common";

/** A welcome email to send. */
interface Email {
  to: string;
}

/** What the worker answers: who, and the process it ran in. */
interface Sent {
  to: string;
  pid: number;
}

@Controller("emails")
export class EmailsController {
  constructor(
    @InjectQueue("emails")
    private readonly queue: BunQueue<Email, Sent>,
    @InjectSummonController("emails")
    private readonly summon: SummonController,
  ) {}

  @Post()
  async add(@Body() body: Email) {
    const job = await this.queue.add("welcome", body);
    return { id: job.id };
  }

  @Get("workers")
  async workers() {
    const { last } = await this.summon.status();
    const running = await this.queue.listWorkers();
    return { running: running.length, lastSummon: last?.outcome };
  }

  @Get(":id")
  async status(@Param("id") id: string) {
    const job = await this.queue.getJob(id);
    const result = job?.returnValue;
    const here = result ? result.pid === process.pid : undefined;
    return { state: job?.state, ranInThisProcess: here };
  }
}
