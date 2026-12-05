import type { AppUser } from "./app.interface";
import { AllowAnonymous, CurrentUser } from "@kingsleyweb/bun-nest/auth";
import { Controller, Get } from "@nestjs/common";

@Controller()
export class AppController {
  @Get("health")
  @AllowAnonymous()
  health() {
    return "up";
  }

  @Get("me")
  me(@CurrentUser() user: AppUser) {
    return { email: user.email };
  }
}
