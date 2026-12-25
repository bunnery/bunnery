/** The account routes' types. */
import type { AuthSession } from "@bunnery/auth";
import type { ExampleAuth } from "../../helpers/auth";

/** The signed-in user, as `@CurrentUser()` hands it over. */
export type AppUser = AuthSession<ExampleAuth>["user"];

/** What `GET /api/account` answers. */
export interface AccountAnswer {
  /** The user's e-mail address. */
  readonly email: string;
}
