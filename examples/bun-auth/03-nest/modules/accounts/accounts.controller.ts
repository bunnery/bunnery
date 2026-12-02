/**
 * The accounts routes, behind the app's global `AuthGuard`: the user and the
 * session as handler parameters, and an admin-only route.
 */
import type { BunRequest } from "@kingsleyweb/bun-common";
import type {
  AppSession,
  AppUser,
  MeAnswer,
  SessionAnswer,
  UsersAnswer,
} from "./accounts.interface";
import { CurrentUser, RequireRoles, Session } from "@kingsleyweb/bun-nest/auth";
import { Controller, Get, Inject, Req } from "@nestjs/common";
import { AccountsService } from "./accounts.service";

@Controller("account")
export class AccountsController {
  constructor(
    /** Calls into better-auth for the admin route. */
    @Inject(AccountsService) private readonly accounts: AccountsService,
  ) {}

  /** `GET /account/me`: `401` without a session. */
  @Get("me")
  me(@CurrentUser() user: AppUser): MeAnswer {
    return { email: user.email, role: user.role };
  }

  /** `GET /account/session`: the session `AuthGuard` looked up, no second lookup. */
  @Get("session")
  session(@Session() found: AppSession): SessionAnswer {
    return {
      userId: found.session.userId,
      expiresAt: found.session.expiresAt.toISOString(),
    };
  }

  /** `GET /account/users`: `403` unless the user's role is `admin`. */
  @Get("users")
  @RequireRoles("admin")
  users(@Req() request: BunRequest): Promise<UsersAnswer> {
    return this.accounts.listUsers(request.headersObj);
  }
}
