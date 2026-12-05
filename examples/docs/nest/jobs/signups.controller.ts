import type { WelcomeEmail } from "./emails.interface";
import { BunQueue } from "@kingsleyweb/bun-jobs";
import { InjectQueue } from "@kingsleyweb/bun-nest/jobs";
import { Body, Controller, Get, HttpCode, Post } from "@nestjs/common";
import { EmailsService } from "./emails.service";

@Controller()
export class SignupsController {
  constructor(
    @InjectQueue("emails")
    private readonly emails: BunQueue<WelcomeEmail>,
    private readonly sender: EmailsService,
  ) {}

  @Post("signups")
  @HttpCode(202)
  async signUp(@Body() body: WelcomeEmail) {
    await this.emails.add("welcome", { to: body.to });
    return { queued: true };
  }

  @Get("sent")
  sent() {
    return this.sender.sent;
  }
}
