import type { AppSession } from "./auth.interface";
import type { Me } from "./auth.dto";
import { Controller, Get, UseGuards } from "@nestjs/common";
import { Validate } from "@bunnery/nest";
import { AuthGuard, CurrentUser } from "@bunnery/nest/auth";
import { MeDto, SessionProblemDto } from "./auth.dto";

/** `GET /me`: who is signed in, or `401` without a session. */
@Controller("me")
@UseGuards(AuthGuard)
export class MeController {
  /** The signed-in user. */
  @Get()
  @Validate({ responses: { 200: MeDto, 401: SessionProblemDto } })
  me(@CurrentUser() user: AppSession["user"]): Me {
    return { id: user.id, email: user.email, name: user.name };
  }
}
