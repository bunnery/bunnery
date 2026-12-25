import type { AppUser } from "./app.interface";
import { CurrentUser } from "@bunnery/nest/auth";
import { Controller, Get } from "@nestjs/common";

@Controller()
export class AppController {
  @Get("me")
  me(@CurrentUser() user: AppUser) {
    return { name: user.name };
  }
}
