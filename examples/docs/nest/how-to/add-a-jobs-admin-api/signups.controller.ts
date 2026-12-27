import { BunQueue } from "@bunnery/jobs";
import { InjectQueue } from "@bunnery/nest/jobs";
import { Controller, HttpCode, Post } from "@nestjs/common";

/** One of your own routes, which adds a job. */
@Controller("signups")
export class SignupsController {
  constructor(
    @InjectQueue("emails") private emails: BunQueue<{ to: string }>,
  ) {}

  @Post()
  @HttpCode(202)
  async signUp() {
    await this.emails.add("welcome", { to: "ada@example.com" });
    return { queued: true };
  }
}
