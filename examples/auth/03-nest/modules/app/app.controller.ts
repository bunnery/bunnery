/** The app's public route: `@AllowAnonymous()` under the global guard. */
import type { AppUser } from "../accounts/accounts.interface";
import type { HealthAnswer } from "./app.interface";
import { AllowAnonymous, CurrentUser } from "@kingsleyweb/bun-nest/auth";
import { Controller, Get } from "@nestjs/common";

@Controller()
export class AppController {
  /** `GET /health`: open to all; the session is still looked up, `null` without one. */
  @Get("health")
  @AllowAnonymous()
  health(@CurrentUser() user: AppUser | null): HealthAnswer {
    return { up: true, signedIn: user !== null };
  }
}
