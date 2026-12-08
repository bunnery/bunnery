/**
 * The accounts module's logic: calls into the app's own better-auth
 * instance, injected with `@InjectAuth()`.
 */
import type { ExampleAuth } from "../../../shared/auth";
import type { UsersAnswer } from "./accounts.interface";
import { InjectAuth } from "@kingsleyweb/bun-nest/auth";
import { Injectable } from "@nestjs/common";

@Injectable()
export class AccountsService {
  constructor(
    /** The instance `AuthModule.forRoot()` provides as `AUTH`. */
    @InjectAuth() private readonly auth: ExampleAuth,
  ) {}

  /**
   * Every user, through the admin plugin's `listUsers` with the caller's
   * headers, so better-auth checks the caller's own session and role too.
   */
  async listUsers(headers: Headers): Promise<UsersAnswer> {
    const found = await this.auth.api.listUsers({ headers, query: {} });
    return {
      total: found.total,
      emails: found.users.map((user) => user.email),
    };
  }
}
