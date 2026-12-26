/** The app's signed-in routes, behind `AuthGuard`. */
import type { AdminAnswer, AppUser, MeAnswer } from "./me.interface";
import { AuthGuard, CurrentUser, RequireRoles } from "@bunnery/nest/auth";
import { Controller, Get, UseGuards } from "@nestjs/common";

/** The signed-in person, and a route for admins only. */
@Controller("me")
@UseGuards(AuthGuard)
export class MeController {
  /** Who is signed in: `AuthGuard` refuses anyone else with a `401`. */
  @Get()
  me(@CurrentUser() user: AppUser): MeAnswer {
    return { email: user.email };
  }

  /** Admins only: a signed-in user without the role is refused with a `403`. */
  @Get("admin")
  @RequireRoles("admin")
  admin(): AdminAnswer {
    return { admin: true };
  }
}
