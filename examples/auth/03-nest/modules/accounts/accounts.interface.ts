/**
 * The types of the accounts module: the session the example's instance
 * gives, and what its routes answer.
 */
import type { AuthSession } from "@kingsleyweb/bun-auth";
import type { ExampleAuth } from "../../../shared/auth";

/** The session of the example's instance: `{ session, user }`, the admin plugin's `role` included. */
export type AppSession = AuthSession<ExampleAuth>;

/** The signed-in user, as `@CurrentUser()` hands it over. */
export type AppUser = AppSession["user"];

/** What `GET /account/me` answers. */
export interface MeAnswer {
  /** The user's e-mail address. */
  readonly email: string;
  /** The admin plugin's role (`"user"` until an admin changes it). */
  readonly role: string | null | undefined;
}

/** What `GET /account/session` answers. */
export interface SessionAnswer {
  /** The session's user id, the same as the user's. */
  readonly userId: string;
  /** When the session expires, as an ISO string. */
  readonly expiresAt: string;
}

/** What `GET /account/users` answers. */
export interface UsersAnswer {
  /** How many users there are. */
  readonly total: number;
  /** Their e-mail addresses. */
  readonly emails: readonly string[];
}
