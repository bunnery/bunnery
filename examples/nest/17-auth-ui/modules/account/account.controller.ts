/** The app's own signed-in route, behind `AuthGuard`. */
import type { AccountAnswer, AppUser } from "./account.interface";
import { CurrentUser } from "@bunnery/nest/auth";
import { Controller, Get } from "@nestjs/common";

/** The signed-in person's account. */
@Controller("account")
export class AccountController {
  /** Who is signed in: `AuthGuard` answers `401` before this runs for anyone else. */
  @Get()
  me(@CurrentUser() user: AppUser): AccountAnswer {
    return { email: user.email };
  }
}
