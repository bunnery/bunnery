import type { DeadLetter } from "@bunnery/jobs";
import type { WelcomeEmail } from "./emails.interface";
import { BunQueue } from "@bunnery/jobs";
import { InjectQueue } from "@bunnery/nest/jobs";
import { Body, Controller, Get, Param, Post } from "@nestjs/common";

@Controller("emails")
export class EmailsController {
  constructor(
    @InjectQueue("emails")
    private readonly emails: BunQueue<WelcomeEmail>,
    @InjectQueue("emails-dead")
    private readonly dead: BunQueue<DeadLetter<WelcomeEmail>>,
  ) {}

  @Post()
  async send(@Body() body: WelcomeEmail) {
    const job = await this.emails.add("welcome", body);
    return { id: job.id };
  }

  @Get("dead")
  async gaveUp() {
    const letters = await this.dead.list("waiting");
    return letters.map((letter) => letter.data.data.to);
  }

  @Get(":id")
  async status(@Param("id") id: string) {
    const job = await this.emails.getJob(id);
    return {
      state: job?.state,
      tries: job?.attemptsMade,
      lastError: job?.failedReason?.message ?? null,
    };
  }
}
